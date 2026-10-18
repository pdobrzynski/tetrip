import { describe, it, expect } from 'vitest'
import type { IncomingMessage } from 'http'
import { isLocalHost, isLocalOrigin, isTrustedUpgrade } from '../localGuard'

function upgrade(headers: Record<string, string>, url = '/ws?t=secret'): IncomingMessage {
  return { headers, url } as unknown as IncomingMessage
}

describe('isLocalHost', () => {
  it('accepts this machine on the server port', () => {
    expect(isLocalHost('localhost:4445', 4445)).toBe(true)
    expect(isLocalHost('127.0.0.1:4445', 4445)).toBe(true)
    expect(isLocalHost('[::1]:4445', 4445)).toBe(true)
  })

  it('rejects other hosts, ports and a missing header (DNS rebinding)', () => {
    expect(isLocalHost('evil.example:4445', 4445)).toBe(false)
    expect(isLocalHost('localhost:4444', 4445)).toBe(false)
    expect(isLocalHost(undefined, 4445)).toBe(false)
  })
})

describe('isLocalOrigin', () => {
  it('accepts the viewer page and non-browser clients without an Origin', () => {
    expect(isLocalOrigin('http://localhost:4445', 4445)).toBe(true)
    expect(isLocalOrigin(undefined, 4445)).toBe(true)
  })

  it('rejects any other site', () => {
    expect(isLocalOrigin('https://evil.example', 4445)).toBe(false)
    expect(isLocalOrigin('http://localhost:3000', 4445)).toBe(false)
  })
})

describe('isTrustedUpgrade', () => {
  const local = { host: 'localhost:4445', origin: 'http://localhost:4445' }

  it('accepts the viewer page with the token', () => {
    expect(isTrustedUpgrade(upgrade(local), 4445, 'secret')).toBe(true)
  })

  it('refuses a WebSocket opened by a foreign page', () => {
    expect(isTrustedUpgrade(upgrade({ ...local, origin: 'https://evil.example' }), 4445, 'secret')).toBe(false)
  })

  it('refuses a missing or wrong token', () => {
    expect(isTrustedUpgrade(upgrade(local, '/ws'), 4445, 'secret')).toBe(false)
    expect(isTrustedUpgrade(upgrade(local, '/ws?t=guess'), 4445, 'secret')).toBe(false)
  })
})
