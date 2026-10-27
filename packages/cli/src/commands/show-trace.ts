import { Command } from 'commander'
import { createServer, IncomingMessage, ServerResponse } from 'http'
import { readFileSync, readdirSync, existsSync, statSync } from 'fs'
import { resolve, join, extname } from 'path'
import { spawn } from 'child_process'
import AdmZip from 'adm-zip'
import { isLocalHost } from '../localGuard'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

export const showTraceCommand = new Command('show-trace')
  .description('Open the trace viewer in the default browser')
  .argument('[target]', 'Test name to open directly (optional - opens the index otherwise)')
  .option('-d, --dir <dir>', 'Trace output directory', 'results/traces')
  .option('-p, --port <port>', 'Viewer server port', '4444')
  .action((target: string | undefined, opts: { dir: string; port: string }) => {
    const port = parseInt(opts.port, 10)
    const traceDir = resolve(process.cwd(), opts.dir)
    const dist = findViewerDist()

    if (!dist) {
      console.error(
        'Trace viewer assets are missing from the moblight package - reinstall it.\n' +
          '(Working in the moblight repo? Build them with: pnpm build)'
      )
      process.exit(1)
    }

    const server = createServer((req, res) => {
      if (!isLocalHost(req.headers.host, port)) {
        res.writeHead(403).end()
        return
      }
      handleRequest(req, res, traceDir, dist)
    })

    server.listen(port, 'localhost', () => {
      const url = target ? `http://localhost:${port}/?trace=${encodeURIComponent(target)}` : `http://localhost:${port}/`
      console.log(`\nMoblight trace viewer  →  ${url}\n`)
      openInBrowser(url)
      console.log('Press Ctrl+C to stop.\n')
    })

    server.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        console.error(`Port ${port} is already in use. Try: --port <other>`)
      } else {
        console.error(err.message)
      }
      process.exit(1)
    })

    process.on('SIGINT', () => {
      server.close()
      process.exit(0)
    })
    process.on('SIGTERM', () => {
      server.close()
      process.exit(0)
    })
  })

function handleRequest(req: IncomingMessage, res: ServerResponse, traceDir: string, dist: string) {
  const url = new URL(req.url ?? '/', `http://localhost`)
  const pathname = url.pathname

  try {
    if (pathname === '/api/traces') {
      return serveTraceIndex(res, traceDir)
    }
    if (pathname.startsWith('/api/trace/')) {
      const name = decodeURIComponent(pathname.slice('/api/trace/'.length))
      return serveTrace(res, traceDir, name)
    }
    if (pathname.startsWith('/api/diagnostics/')) {
      const name = decodeURIComponent(pathname.slice('/api/diagnostics/'.length))
      return serveDiagnostics(res, traceDir, name)
    }
    if (pathname.startsWith('/api/screenshot/')) {
      const rest = decodeURIComponent(pathname.slice('/api/screenshot/'.length))
      return serveScreenshot(res, traceDir, rest)
    }
    return serveStatic(res, dist, pathname)
  } catch (err) {
    res.writeHead(500).end(String(err))
  }
}

function serveTraceIndex(res: ServerResponse, traceDir: string) {
  const indexDir = join(traceDir, '.index')
  if (!existsSync(indexDir)) {
    json(res, [])
    return
  }

  const entries = readdirSync(indexDir)
    .filter((f) => f.endsWith('.json'))
    .flatMap((f) => {
      try {
        return [JSON.parse(readFileSync(join(indexDir, f), 'utf-8'))]
      } catch {
        return []
      }
    })

  entries.sort((a: { status: string; savedAt: number }, b: { status: string; savedAt: number }) => {
    if (a.status === 'fail' && b.status !== 'fail') return -1
    if (b.status === 'fail' && a.status !== 'fail') return 1
    return b.savedAt - a.savedAt
  })

  json(res, entries)
}

function slug(s: string): string {
  return s
    .replace(/[^a-z0-9]+/gi, '_')
    .replace(/^_|_$/g, '')
    .toLowerCase()
}

/**
 * The zip for a trace id (what the viewer sends) or, for `show-trace <test name>`,
 * the most recent trace of a test with that name.
 */
function findZip(traceDir: string, key: string): string | null {
  const direct = join(traceDir, `${slug(key)}.zip`)
  if (existsSync(direct)) return direct
  const indexDir = join(traceDir, '.index')
  if (!existsSync(indexDir)) return null
  let best: { id: string; savedAt: number } | null = null
  for (const f of readdirSync(indexDir)) {
    if (!f.endsWith('.json')) continue
    try {
      const entry = JSON.parse(readFileSync(join(indexDir, f), 'utf-8')) as {
        id?: string
        name: string
        savedAt: number
      }
      if (entry.id && entry.name === key && (!best || entry.savedAt > best.savedAt))
        best = { id: entry.id, savedAt: entry.savedAt }
    } catch {}
  }
  const zip = best && join(traceDir, `${best.id}.zip`)
  return zip && existsSync(zip) ? zip : null
}

function serveTrace(res: ServerResponse, traceDir: string, name: string) {
  const zipPath = findZip(traceDir, name)

  if (!zipPath) {
    res.writeHead(404).end('Trace not found')
    return
  }

  const entry = new AdmZip(zipPath).getEntry('trace.json')
  if (!entry) {
    res.writeHead(404).end('trace.json missing in zip')
    return
  }

  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(entry.getData())
}

function serveDiagnostics(res: ServerResponse, traceDir: string, name: string) {
  const zipPath = findZip(traceDir, name)

  if (!zipPath) {
    res.writeHead(404).end('Trace not found')
    return
  }

  // diagnostics.jsonl is written only when MOBLIGHT_DIAG was set during the
  // run. A 204 (no content) tells the viewer to render the timeline without
  // the diagnostics swimlanes rather than treating absence as an error.
  const entry = new AdmZip(zipPath).getEntry('diagnostics.jsonl')
  if (!entry) {
    res.writeHead(204).end()
    return
  }

  res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
  res.end(entry.getData())
}

function serveScreenshot(res: ServerResponse, traceDir: string, rest: string) {
  const slash = rest.indexOf('/')
  if (slash === -1) {
    res.writeHead(400).end('Bad screenshot path')
    return
  }

  const file = rest.slice(slash + 1)
  const zipPath = findZip(traceDir, rest.slice(0, slash))

  if (!zipPath) {
    res.writeHead(404).end('Trace not found')
    return
  }

  const entry = new AdmZip(zipPath).getEntry(file)
  if (!entry) {
    res.writeHead(404).end('Screenshot not found')
    return
  }

  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=3600' })
  res.end(entry.getData())
}

function serveStatic(res: ServerResponse, dist: string, pathname: string) {
  let filePath = join(dist, pathname === '/' ? 'index.html' : pathname)

  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    filePath = join(dist, 'index.html')
  }

  const mime = MIME[extname(filePath)] ?? 'application/octet-stream'
  res.writeHead(200, { 'Content-Type': mime })
  res.end(readFileSync(filePath))
}

function json(res: ServerResponse, data: unknown) {
  const body = JSON.stringify(data)
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(body)
}

function findViewerDist(): string | null {
  const candidates = [join(__dirname, '../../../viewer/dist'), join(__dirname, '../../viewer-dist')]
  return candidates.find((p) => existsSync(p) && existsSync(join(p, 'index.html'))) ?? null
}

function openInBrowser(url: string): void {
  if (process.platform === 'win32') {
    // cmd would cut the URL at `&` (a command separator).
    spawn('cmd', ['/c', 'start', '', url.replace(/[&^|<>()]/g, '^$&')], { detached: true, stdio: 'ignore' }).unref()
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref()
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
  }
}
