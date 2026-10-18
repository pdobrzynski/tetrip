import { randomBytes, timingSafeEqual } from 'crypto'
import type { IncomingMessage } from 'http'

/**
 * Guards for the local viewer servers. Browsers let any web page open a
 * WebSocket to localhost and, through DNS rebinding, send HTTP requests to it,
 * so the servers check who is asking:
 *  - Host must name this machine (defeats DNS rebinding),
 *  - Origin, when present, must be the viewer itself (defeats cross-site WebSockets),
 *  - the live inspector's WebSocket must also carry the token from the opened URL.
 */

function localAuthorities(port: number): string[] {
  return [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]
}

export function isLocalHost(host: string | undefined, port: number): boolean {
  return host !== undefined && localAuthorities(port).includes(host.toLowerCase())
}

export function isLocalOrigin(origin: string | undefined, port: number): boolean {
  if (origin === undefined) return true
  return localAuthorities(port).some((a) => origin.toLowerCase() === `http://${a}`)
}

export function generateViewerToken(): string {
  return randomBytes(24).toString('hex')
}

function tokensEqual(given: string, expected: string): boolean {
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** True when a WebSocket upgrade comes from the viewer page on this machine and carries `token`. */
export function isTrustedUpgrade(req: IncomingMessage, port: number, token: string): boolean {
  if (!isLocalHost(req.headers.host, port) || !isLocalOrigin(req.headers.origin, port)) return false
  const given = new URL(req.url ?? '/', 'http://localhost').searchParams.get('t')
  return given !== null && tokensEqual(given, token)
}
