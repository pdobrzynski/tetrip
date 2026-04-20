import { Command } from 'commander'
import { createServer, IncomingMessage, ServerResponse } from 'http'
import { existsSync, readFileSync, statSync } from 'fs'
import { join, extname } from 'path'
import { resolve } from 'path'
import { spawn } from 'child_process'
import { WebSocketServer, WebSocket } from 'ws'
import { LiveSession } from '@moblight/client'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'application/javascript',
  '.css':  'text/css',
  '.json': 'application/json',
  '.svg':  'image/svg+xml',
  '.ico':  'image/x-icon',
  '.woff2':'font/woff2',
}

// ── WS message shapes ────────────────────────────────────────────────────────

type ServerMsg =
  | { kind: 'snapshot';   nodes: object[];  screenshot: string | null }
  | { kind: 'tree';       nodes: object[] }
  | { kind: 'screenshot'; data: string }
  | { kind: 'event';      event: object }
  | { kind: 'error';      message: string }

// Mirror of ActionRequest in adapter.ts — same shape, defined locally to avoid
// cross-package import of a browser-side type.
type ClientMsg =
  | { kind: 'tap';       nodeId: string }
  | { kind: 'longPress'; nodeId: string }
  | { kind: 'scroll';    nodeId: string; direction: 'up' | 'down' | 'left' | 'right' }
  | { kind: 'type';      text: string }
  | { kind: 'goBack' }

// ── Command ───────────────────────────────────────────────────────────────────

export const serveCommand = new Command('serve')
  .description('Start the live device inspector (requires moblight connect first)')
  .option('-p, --port <port>',      'Inspector server port',    '4445')
  .option('-g, --grpc-port <port>', 'Device gRPC port',         '7777')
  .action(async (opts: { port: string; grpcPort: string }) => {
    const httpPort = parseInt(opts.port, 10)
    const grpcPort = parseInt(opts.grpcPort, 10)
    const dist     = findViewerDist()

    if (!dist) {
      console.error('Viewer not built. Run:\n  pnpm build:viewer')
      process.exit(1)
    }

    // ── Connect to device ─────────────────────────────────────────────────────

    console.log(`Connecting to device gRPC at localhost:${grpcPort}...`)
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

    // ── Fetch initial snapshot ────────────────────────────────────────────────

    const { nodes: initNodes, screenshot: initShot } = await session.initialSnapshot()
    let currentNodes:      object[] = initNodes
    let currentScreenshot: string | null = initShot ? initShot.toString('base64') : null

    // ── HTTP + WebSocket server ───────────────────────────────────────────────

    const httpServer = createServer((req: IncomingMessage, res: ServerResponse) => {
      serveStatic(req, res, dist)
    })

    const wss = new WebSocketServer({ server: httpServer })
    const clients = new Set<WebSocket>()

    function broadcast(msg: ServerMsg): void {
      const json = JSON.stringify(msg)
      for (const ws of clients) {
        if (ws.readyState === WebSocket.OPEN) ws.send(json)
      }
    }

    wss.on('connection', (ws: WebSocket) => {
      clients.add(ws)
      ws.send(JSON.stringify({
        kind:       'snapshot',
        nodes:      currentNodes,
        screenshot: currentScreenshot,
      } satisfies ServerMsg))

      ws.on('message', (data: Buffer) => {
        let msg: ClientMsg
        try { msg = JSON.parse(data.toString()) as ClientMsg }
        catch { return }
        handleAction(session, msg).catch(err => {
          ws.send(JSON.stringify({ kind: 'error', message: String(err) } satisfies ServerMsg))
        })
      })

      ws.on('close', () => clients.delete(ws))
      ws.on('error', () => clients.delete(ws))
    })

    // ── Stream gRPC events → WebSocket ────────────────────────────────────────

    session.start(
      (event) => {
        currentNodes = session.currentNodes
        broadcast({ kind: 'tree',  nodes: currentNodes })
        broadcast({ kind: 'event', event })
      },
      (jpeg) => {
        currentScreenshot = jpeg.toString('base64')
        broadcast({ kind: 'screenshot', data: currentScreenshot })
      },
    )

    // ── Start listening ───────────────────────────────────────────────────────

    httpServer.listen(httpPort, 'localhost', () => {
      const url = `http://localhost:${httpPort}/?mode=live`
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

    const shutdown = () => { session.stop(); httpServer.close(); process.exit(0) }
    process.on('SIGINT',  shutdown)
    process.on('SIGTERM', shutdown)
  })

// ── Action dispatch ───────────────────────────────────────────────────────────

async function handleAction(session: LiveSession, msg: ClientMsg): Promise<void> {
  switch (msg.kind) {
    case 'tap':       return session.tap(msg.nodeId)
    case 'longPress': return session.longPress(msg.nodeId)
    case 'type':      return session.type(msg.text)
    case 'scroll':    return session.scroll(msg.nodeId, msg.direction)
    case 'goBack':    return session.goBack()
  }
}

// ── Static file serving ───────────────────────────────────────────────────────

function serveStatic(req: IncomingMessage, res: ServerResponse, dist: string): void {
  const pathname = new URL(req.url ?? '/', 'http://localhost').pathname
  let filePath   = join(dist, pathname === '/' ? 'index.html' : pathname)

  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    filePath = join(dist, 'index.html')
  }

  const mime = MIME[extname(filePath)] ?? 'application/octet-stream'
  res.writeHead(200, { 'Content-Type': mime })
  res.end(readFileSync(filePath))
}

function findViewerDist(): string | null {
  const candidates = [
    join(__dirname, '../../../viewer/dist'),
    join(__dirname, '../../viewer-dist'),
  ]
  return candidates.find(p => existsSync(p) && existsSync(join(p, 'index.html'))) ?? null
}

function openInBrowser(url: string): void {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref()
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref()
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
  }
}
