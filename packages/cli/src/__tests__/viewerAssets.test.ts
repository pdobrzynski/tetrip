import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { ServerResponse } from 'http'
import { serveStatic } from '../viewerAssets'

let dist: string

beforeAll(() => {
  dist = mkdtempSync(join(tmpdir(), 'moblight-viewer-'))
  writeFileSync(join(dist, 'index.html'), '<html>viewer</html>')
  mkdirSync(join(dist, 'assets'))
  writeFileSync(join(dist, 'assets', 'app.js'), 'console.log(1)')
  writeFileSync(join(dist, 'assets', 'font.woff2'), 'font')
  writeFileSync(join(dist, 'assets', 'data.bin'), 'bin')
})

afterAll(() => rmSync(dist, { recursive: true, force: true }))

/** What serveStatic() sent: status, Content-Type and body. */
function serve(pathname: string): { status: number; type: string; body: string } {
  const sent = { status: 0, type: '', body: '' }
  const res = {
    writeHead(status: number, headers: Record<string, string>) {
      sent.status = status
      sent.type = headers['Content-Type'] ?? ''
      return res
    },
    end(body: Buffer) {
      sent.body = body.toString()
    },
  }
  serveStatic(res as unknown as ServerResponse, dist, pathname)
  return sent
}

describe('serveStatic', () => {
  it('serves index.html for /', () => {
    expect(serve('/')).toEqual({ status: 200, type: 'text/html; charset=utf-8', body: '<html>viewer</html>' })
  })

  it('serves an asset with its MIME type', () => {
    expect(serve('/assets/app.js')).toEqual({ status: 200, type: 'application/javascript', body: 'console.log(1)' })
    expect(serve('/assets/font.woff2').type).toBe('font/woff2')
  })

  it('serves an unknown extension as binary', () => {
    expect(serve('/assets/data.bin').type).toBe('application/octet-stream')
  })

  it('falls back to index.html for client-side routes and directories', () => {
    expect(serve('/trace/login_test').body).toBe('<html>viewer</html>')
    expect(serve('/assets').body).toBe('<html>viewer</html>')
  })
})
