import { Command } from 'commander'
import { createServer, IncomingMessage, ServerResponse } from 'http'
import { existsSync, readFileSync, statSync } from 'fs'
import { join, extname } from 'path'
import { spawn } from 'child_process'
import { WebSocketServer, WebSocket } from 'ws'
import type { LiveNetwork, LiveSession, NetworkEvent } from '@moblight/client/internal'
import { loadConfig } from '../config'
import { generateViewerToken, isLocalHost, isTrustedUpgrade } from '../localGuard'

async function loadInternal(): Promise<typeof import('@moblight/client/internal')> {
  return await import('@moblight/client/internal')
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

/** A network exchange as the live viewer shows it. */
type NetworkEntry = NetworkEvent & { id: number }

/** How many exchanges a newly opened viewer is sent. */
const NETWORK_BACKLOG = 500

type ServerMsg =
  | {
      kind: 'snapshot'
      nodes: object[]
      screenshot: string | null
      /** Null with --no-network, or when the network view could not start. */
      network: { inspect: string[]; app: string | null; entries: NetworkEntry[] } | null
    }
  | { kind: 'network'; entry: NetworkEntry }
  | { kind: 'tree'; nodes: object[] }
  | { kind: 'screenshot'; data: string }
  | { kind: 'event'; event: object }
  | { kind: 'error'; message: string }

type ClientMsg =
  | { kind: 'tap'; nodeId: string }
  | { kind: 'longPress'; nodeId: string }
  | { kind: 'scroll'; nodeId: string; direction: 'up' | 'down' | 'left' | 'right' }
  | { kind: 'type'; text: string }
  | { kind: 'goBack' }

export const serveCommand = new Command('serve')
  .description('Start the live device inspector (requires moblight connect first)')
  .option('-p, --port <port>', 'Inspector server port', '4445')
  .option('-g, --grpc-port <port>', 'Device gRPC port', '7777')
  .option('-s, --serial <serial>', 'Device serial (default: the one forwarded to --grpc-port)')
  .option('--no-network', "Leave the device's HTTP proxy alone: no live network panel")
  .option('--inspect <hosts>', 'Comma-separated hosts to decrypt and show in full in the network panel')
  .option(
    '--app <package>',
    "The network panel shows this app's requests first (default: MOBLIGHT_APP, then config's app)"
  )
  .action(
    async (opts: {
      port: string
      grpcPort: string
      serial?: string
      network: boolean
      inspect?: string
      app?: string
    }) => {
      const httpPort = parseInt(opts.port, 10)
      const grpcPort = parseInt(opts.grpcPort, 10)
      const dist = findViewerDist()

      if (!dist) {
        console.error(
          'Trace viewer assets are missing from the moblight package - reinstall it.\n' +
            '(Working in the moblight repo? Build them with: pnpm build)'
        )
        process.exit(1)
      }

      console.log(`Connecting to device gRPC at localhost:${grpcPort}...`)
      const { LiveSession } = await loadInternal()
      let session: LiveSession
      try {
        session = await LiveSession.connect(grpcPort)
      } catch {
        console.error(
          `Could not reach device at localhost:${grpcPort}.\n` +
            `Run 'moblight connect' first to set up the ADB tunnel.`
        )
        process.exit(1)
      }

      console.log('Device connected.')

      const { nodes: initNodes, screenshot: initShot } = await session.initialSnapshot()
      let currentNodes: object[] = initNodes
      let currentScreenshot: string | null = initShot ? initShot.toString('base64') : null

      const viewerToken = generateViewerToken()

      const httpServer = createServer((req: IncomingMessage, res: ServerResponse) => {
        if (!isLocalHost(req.headers.host, httpPort)) {
          res.writeHead(403).end()
          return
        }
        serveStatic(req, res, dist)
      })

      const wss = new WebSocketServer({
        server: httpServer,
        verifyClient: ({ req }: { req: IncomingMessage }) => isTrustedUpgrade(req, httpPort, viewerToken),
      })
      const clients = new Set<WebSocket>()

      function broadcast(msg: ServerMsg): void {
        const json = JSON.stringify(msg)
        for (const ws of clients) {
          if (ws.readyState === WebSocket.OPEN) ws.send(json)
        }
      }

      const networkEntries: NetworkEntry[] = []
      const network =
        opts.network !== false
          ? await startNetwork(opts, grpcPort, (entry) => {
              networkEntries.push(entry)
              if (networkEntries.length > NETWORK_BACKLOG) networkEntries.shift()
              broadcast({ kind: 'network', entry })
            })
          : null

      wss.on('connection', (ws: WebSocket) => {
        clients.add(ws)
        ws.send(
          JSON.stringify({
            kind: 'snapshot',
            nodes: currentNodes,
            screenshot: currentScreenshot,
            network: network && {
              inspect: network.inspect,
              app: network.app,
              entries: networkEntries,
            },
          } satisfies ServerMsg)
        )

        ws.on('message', (data: Buffer) => {
          let msg: ClientMsg
          try {
            msg = JSON.parse(data.toString()) as ClientMsg
          } catch {
            return
          }
          handleAction(session, msg).catch((err) => {
            ws.send(JSON.stringify({ kind: 'error', message: String(err) } satisfies ServerMsg))
          })
        })

        ws.on('close', () => clients.delete(ws))
        ws.on('error', () => clients.delete(ws))
      })

      session.start(
        (event) => {
          currentNodes = session.currentNodes
          broadcast({ kind: 'tree', nodes: currentNodes })
          broadcast({ kind: 'event', event })
        },
        (jpeg) => {
          currentScreenshot = jpeg.toString('base64')
          broadcast({ kind: 'screenshot', data: currentScreenshot })
        }
      )

      httpServer.listen(httpPort, 'localhost', () => {
        const url = `http://localhost:${httpPort}/?mode=live&t=${viewerToken}`
        console.log(`\nMoblight live inspector  →  ${url}\n`)
        openInBrowser(url)
        console.log('Press Ctrl+C to stop.\n')
      })

      httpServer.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE') {
          console.error(`Port ${httpPort} is in use. Try: --port <other>`)
        } else {
          console.error(err.message)
        }
        process.exit(1)
      })

      let stopping = false
      const shutdown = async () => {
        if (stopping) return
        stopping = true
        session.stop()
        httpServer.close()
        await network?.live
          .stop()
          .catch((err: Error) => console.error(`Could not put the device's proxy back: ${err.message}`))
        process.exit(0)
      }
      process.on('SIGINT', () => void shutdown())
      process.on('SIGTERM', () => void shutdown())
      // Closing the terminal window (Windows sends SIGHUP and allows a few seconds).
      process.on('SIGHUP', () => void shutdown())
    }
  )

/**
 * Starts the live network view: the device's proxy points at a mock server
 * that decrypts the inspected hosts (--inspect plus moblight.config's
 * api.proxy hosts) and tunnels the rest. On failure the inspector runs on
 * without it - null.
 */
async function startNetwork(
  opts: { serial?: string; inspect?: string; app?: string },
  grpcPort: number,
  onEntry: (entry: NetworkEntry) => void
): Promise<{ live: LiveNetwork; inspect: string[]; app: string | null } | null> {
  const { LiveNetwork, serialForwardedTo, DEFAULT_API_DEVICE_PORT } = await loadInternal()
  const config = await loadConfig()
  const serial = opts.serial ?? (await serialForwardedTo(grpcPort))
  if (!serial) {
    console.warn(`Network panel off: could not tell which device is on port ${grpcPort} - pass -s <serial>.`)
    return null
  }
  const inspect = [
    ...(opts.inspect ?? '').split(','),
    ...(config.api?.proxy?.hosts ?? []),
    ...(config.api?.proxy?.inspect ?? []),
  ]
    .map((h) => h.trim().toLowerCase())
    .filter((h, i, all) => h && all.indexOf(h) === i)
  let id = 0
  let live: LiveNetwork
  try {
    live = await LiveNetwork.start({
      serial,
      devicePort: config.api?.devicePort ?? DEFAULT_API_DEVICE_PORT,
      inspect,
      onExchange: (event) => onEntry({ ...event, id: ++id }),
    })
  } catch (err) {
    console.warn(`Network panel off: ${(err as Error).message}`)
    return null
  }
  console.log(
    `Network: ${serial}'s HTTP proxy points at moblight until you stop serve.` +
      (inspect.length
        ? `\n  Decrypting: ${inspect.join(', ')} (the app's debug build must trust \`moblight ca\`); other hosts show by host only.`
        : `\n  Hosts show by host only - to see a host's requests in full: --inspect <host>.`) +
      `\n  --no-network leaves the proxy alone.`
  )
  return { live, inspect, app: opts.app ?? process.env.MOBLIGHT_APP ?? config.app ?? null }
}

async function handleAction(session: LiveSession, msg: ClientMsg): Promise<void> {
  switch (msg.kind) {
    case 'tap':
      return session.tap(msg.nodeId)
    case 'longPress':
      return session.longPress(msg.nodeId)
    case 'type':
      return session.type(msg.text)
    case 'scroll':
      return session.scroll(msg.nodeId, msg.direction)
    case 'goBack':
      return session.goBack()
  }
}

function serveStatic(req: IncomingMessage, res: ServerResponse, dist: string): void {
  const pathname = new URL(req.url ?? '/', 'http://localhost').pathname
  let filePath = join(dist, pathname === '/' ? 'index.html' : pathname)

  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    filePath = join(dist, 'index.html')
  }

  const mime = MIME[extname(filePath)] ?? 'application/octet-stream'
  res.writeHead(200, { 'Content-Type': mime })
  res.end(readFileSync(filePath))
}

function findViewerDist(): string | null {
  const candidates = [join(__dirname, '../../../viewer/dist'), join(__dirname, '../../viewer-dist')]
  return candidates.find((p) => existsSync(p) && existsSync(join(p, 'index.html'))) ?? null
}

function openInBrowser(url: string): void {
  if (process.platform === 'win32') {
    // cmd would cut the URL at `&` (a command separator) - and drop the viewer token after it.
    spawn('cmd', ['/c', 'start', '', url.replace(/[&^|<>()]/g, '^$&')], { detached: true, stdio: 'ignore' }).unref()
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref()
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
  }
}
