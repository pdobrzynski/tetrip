import { Command } from 'commander'
import { createServer, IncomingMessage, ServerResponse } from 'http'
import { readFileSync, readdirSync, existsSync } from 'fs'
import { resolve, join } from 'path'
import AdmZip from 'adm-zip'
import { isLocalHost } from '../localGuard'
import { openInBrowser, requireViewerDist, serveStatic } from '../viewerAssets'

export const showTraceCommand = new Command('show-trace')
  .description('Open the trace viewer in the default browser')
  .argument('[target]', 'Test name to open directly (optional - opens the index otherwise)')
  .option('-d, --dir <dir>', 'Trace output directory', 'results/traces')
  .option('-p, --port <port>', 'Viewer server port', '4444')
  .action(async (target: string | undefined, opts: { dir: string; port: string }) => {
    const port = parseInt(opts.port, 10)
    const { slug } = await import('@moblight/client/internal')
    const traces: Traces = { dir: resolve(process.cwd(), opts.dir), slug }
    const dist = requireViewerDist()

    const server = createServer((req, res) => {
      if (!isLocalHost(req.headers.host, port)) {
        res.writeHead(403).end()
        return
      }
      handleRequest(req, res, traces, dist)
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

/** The trace directory, and how the fixtures name the trace zips in it. */
type Traces = { dir: string; slug: (s: string) => string }

function handleRequest(req: IncomingMessage, res: ServerResponse, traces: Traces, dist: string) {
  const url = new URL(req.url ?? '/', `http://localhost`)
  const pathname = url.pathname

  try {
    if (pathname === '/api/traces') {
      return serveTraceIndex(res, traces.dir)
    }
    if (pathname.startsWith('/api/trace/')) {
      const name = decodeURIComponent(pathname.slice('/api/trace/'.length))
      return serveTrace(res, traces, name)
    }
    if (pathname.startsWith('/api/diagnostics/')) {
      const name = decodeURIComponent(pathname.slice('/api/diagnostics/'.length))
      return serveDiagnostics(res, traces, name)
    }
    if (pathname.startsWith('/api/screenshot/')) {
      const rest = decodeURIComponent(pathname.slice('/api/screenshot/'.length))
      return serveScreenshot(res, traces, rest)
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

/**
 * The zip for a trace id (what the viewer sends) or, for `show-trace <test name>`,
 * the most recent trace of a test with that name.
 */
function findZip({ dir: traceDir, slug }: Traces, key: string): string | null {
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

function serveTrace(res: ServerResponse, traces: Traces, name: string) {
  const zipPath = findZip(traces, name)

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

function serveDiagnostics(res: ServerResponse, traces: Traces, name: string) {
  const zipPath = findZip(traces, name)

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

function serveScreenshot(res: ServerResponse, traces: Traces, rest: string) {
  const slash = rest.indexOf('/')
  if (slash === -1) {
    res.writeHead(400).end('Bad screenshot path')
    return
  }

  const file = rest.slice(slash + 1)
  const zipPath = findZip(traces, rest.slice(0, slash))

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

function json(res: ServerResponse, data: unknown) {
  const body = JSON.stringify(data)
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(body)
}
