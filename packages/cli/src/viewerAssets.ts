import type { ServerResponse } from 'http'
import { existsSync, readFileSync, statSync } from 'fs'
import { join, extname } from 'path'
import { spawn } from 'child_process'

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

/** The built viewer: the repo's `packages/viewer/dist`, else the copy shipped in the package. Exits when neither exists. */
export function requireViewerDist(): string {
  const candidates = [join(__dirname, '../../viewer/dist'), join(__dirname, '../viewer-dist')]
  const dist = candidates.find((p) => existsSync(p) && existsSync(join(p, 'index.html')))
  if (!dist) {
    console.error(
      'Trace viewer assets are missing from the moblight package - reinstall it.\n' +
        '(Working in the moblight repo? Build them with: pnpm build)'
    )
    process.exit(1)
  }
  return dist
}

/** Serves a viewer asset, falling back to index.html so client-side routes load. */
export function serveStatic(res: ServerResponse, dist: string, pathname: string): void {
  let filePath = join(dist, pathname === '/' ? 'index.html' : pathname)

  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    filePath = join(dist, 'index.html')
  }

  const mime = MIME[extname(filePath)] ?? 'application/octet-stream'
  res.writeHead(200, { 'Content-Type': mime })
  res.end(readFileSync(filePath))
}

export function openInBrowser(url: string): void {
  if (process.platform === 'win32') {
    // cmd would cut the URL at `&` (a command separator) - and drop the viewer token after it.
    spawn('cmd', ['/c', 'start', '', url.replace(/[&^|<>()]/g, '^$&')], { detached: true, stdio: 'ignore' }).unref()
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref()
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
  }
}
