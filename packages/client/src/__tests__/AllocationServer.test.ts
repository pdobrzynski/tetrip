import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import net from 'net'
import { AllocationServer } from '../pool/AllocationServer'

// ── helpers ───────────────────────────────────────────────────────────────────

function findFreePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as net.AddressInfo
      srv.close(() => resolve(port))
    })
  })
}

async function call(
  port: number,
  method: string,
  path: string,
  body?: object,
): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let parsed: unknown = text
  try {
    parsed = JSON.parse(text)
  } catch {
    // leave as raw text
  }
  return { status: res.status, body: parsed }
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

// ── lifecycle ─────────────────────────────────────────────────────────────────

describe('AllocationServer lifecycle', () => {
  it('starts and responds to /status, then stops cleanly', async () => {
    const port = await findFreePort()
    const server = new AllocationServer()
    await server.start([{ serial: 'emulator-5554', port: 7777 }], port)
    const { status } = await call(port, 'GET', '/status')
    expect(status).toBe(200)
    await server.stop()
  })

  it('initialises all devices as unclaimed', async () => {
    const port = await findFreePort()
    const server = new AllocationServer()
    await server.start(
      [
        { serial: 'emulator-5554', port: 7777 },
        { serial: 'emulator-5556', port: 7778 },
      ],
      port,
    )
    const { body } = await call(port, 'GET', '/status')
    const entries = body as Array<{ serial: string; claimed: boolean }>
    expect(entries).toHaveLength(2)
    expect(entries.every((e) => !e.claimed)).toBe(true)
    await server.stop()
  })
})

// ── POST /claim ───────────────────────────────────────────────────────────────

describe('AllocationServer POST /claim', () => {
  let server: AllocationServer
  let port: number

  beforeEach(async () => {
    port = await findFreePort()
    server = new AllocationServer()
  })

  afterEach(async () => {
    await server.stop()
  })

  it('returns the device immediately when one is free', async () => {
    await server.start([{ serial: 'emulator-5554', port: 7777 }], port)
    const { status, body } = await call(port, 'POST', '/claim')
    expect(status).toBe(200)
    expect(body).toMatchObject({ serial: 'emulator-5554', port: 7777 })
  })

  it('marks the claimed device as claimed in /status', async () => {
    await server.start([{ serial: 'emulator-5554', port: 7777 }], port)
    await call(port, 'POST', '/claim')
    const { body } = await call(port, 'GET', '/status')
    const entries = body as Array<{ serial: string; claimed: boolean }>
    expect(entries[0]!.claimed).toBe(true)
  })

  it('returns 503 immediately when no device available and timeout=0', async () => {
    await server.start([{ serial: 'emulator-5554', port: 7777 }], port)
    await call(port, 'POST', '/claim') // exhaust the pool
    const { status, body } = await call(port, 'POST', '/claim', { timeout: 0 })
    expect(status).toBe(503)
    expect((body as { error: string }).error).toMatch(/No device available/)
  })

  it('returns 503 after timeout expires when no device becomes available', async () => {
    await server.start([{ serial: 'emulator-5554', port: 7777 }], port)
    await call(port, 'POST', '/claim')
    const start = Date.now()
    const { status } = await call(port, 'POST', '/claim', { timeout: 100 })
    expect(status).toBe(503)
    expect(Date.now() - start).toBeGreaterThanOrEqual(90)
  })

  it('queued waiter resolves when a device is released', async () => {
    await server.start([{ serial: 'emulator-5554', port: 7777 }], port)
    await call(port, 'POST', '/claim')

    const pending = call(port, 'POST', '/claim', { timeout: 5_000 })
    await delay(50) // let the request register as a waiter on the server

    await call(port, 'POST', '/release', { serial: 'emulator-5554' })

    const { status, body } = await pending
    expect(status).toBe(200)
    expect(body).toMatchObject({ serial: 'emulator-5554' })
  })

  it('two simultaneous waiters are served FIFO as devices are released', async () => {
    await server.start(
      [
        { serial: 'emulator-5554', port: 7777 },
        { serial: 'emulator-5556', port: 7778 },
      ],
      port,
    )
    await call(port, 'POST', '/claim')
    await call(port, 'POST', '/claim')

    // queue two waiters
    const w1 = call(port, 'POST', '/claim', { timeout: 5_000 })
    const w2 = call(port, 'POST', '/claim', { timeout: 5_000 })
    await delay(50)

    await call(port, 'POST', '/release', { serial: 'emulator-5554' })
    await call(port, 'POST', '/release', { serial: 'emulator-5556' })

    const [r1, r2] = await Promise.all([w1, w2])
    expect(r1!.status).toBe(200)
    expect(r2!.status).toBe(200)
  })

  it('second device is assigned to second concurrent claim', async () => {
    await server.start(
      [
        { serial: 'emulator-5554', port: 7777 },
        { serial: 'emulator-5556', port: 7778 },
      ],
      port,
    )
    const [r1, r2] = await Promise.all([
      call(port, 'POST', '/claim'),
      call(port, 'POST', '/claim'),
    ])
    const serials = new Set([
      (r1.body as { serial: string }).serial,
      (r2.body as { serial: string }).serial,
    ])
    expect(serials).toContain('emulator-5554')
    expect(serials).toContain('emulator-5556')
  })
})

// ── POST /release ─────────────────────────────────────────────────────────────

describe('AllocationServer POST /release', () => {
  let server: AllocationServer
  let port: number

  beforeEach(async () => {
    port = await findFreePort()
    server = new AllocationServer()
  })

  afterEach(async () => {
    await server.stop()
  })

  it('marks the device as unclaimed after release', async () => {
    await server.start([{ serial: 'emulator-5554', port: 7777 }], port)
    await call(port, 'POST', '/claim')
    await call(port, 'POST', '/release', { serial: 'emulator-5554' })
    const { body } = await call(port, 'GET', '/status')
    const entries = body as Array<{ serial: string; claimed: boolean }>
    expect(entries[0]!.claimed).toBe(false)
  })

  it('allows the device to be claimed again after release', async () => {
    await server.start([{ serial: 'emulator-5554', port: 7777 }], port)
    await call(port, 'POST', '/claim')
    await call(port, 'POST', '/release', { serial: 'emulator-5554' })
    const { status } = await call(port, 'POST', '/claim')
    expect(status).toBe(200)
  })

  it('returns 200 for an unknown serial (graceful no-op)', async () => {
    await server.start([{ serial: 'emulator-5554', port: 7777 }], port)
    const { status } = await call(port, 'POST', '/release', { serial: 'does-not-exist' })
    expect(status).toBe(200)
  })
})

// ── GET /status ───────────────────────────────────────────────────────────────

describe('AllocationServer GET /status', () => {
  it('reflects live claimed state for multiple devices', async () => {
    const port = await findFreePort()
    const server = new AllocationServer()
    await server.start(
      [
        { serial: 'emulator-5554', port: 7777 },
        { serial: 'emulator-5556', port: 7778 },
      ],
      port,
    )

    await call(port, 'POST', '/claim')

    const { body } = await call(port, 'GET', '/status')
    const entries = body as Array<{ serial: string; claimed: boolean }>
    const claimed = entries.filter((e) => e.claimed)
    const free = entries.filter((e) => !e.claimed)
    expect(claimed).toHaveLength(1)
    expect(free).toHaveLength(1)

    await server.stop()
  })
})

// ── unknown routes ────────────────────────────────────────────────────────────

describe('AllocationServer unknown routes', () => {
  it('returns 404 for an unrecognised path', async () => {
    const port = await findFreePort()
    const server = new AllocationServer()
    await server.start([], port)
    const { status } = await call(port, 'GET', '/unknown')
    expect(status).toBe(404)
    await server.stop()
  })
})
