import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import net from 'net'
import { AllocationServer, NO_DEVICES_ERROR } from '../pool/AllocationServer.js'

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
  body?: object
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

  it('binds to an OS-assigned port when given 0 and exposes it via .port', async () => {
    const server = new AllocationServer()
    await server.start([{ serial: 'emulator-5554', port: 7777 }], 0)
    expect(server.port).toBeGreaterThan(0)
    const { status } = await call(server.port, 'GET', '/status')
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
      port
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
      port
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
      port
    )
    const [r1, r2] = await Promise.all([call(port, 'POST', '/claim'), call(port, 'POST', '/claim')])
    const serials = new Set([(r1.body as { serial: string }).serial, (r2.body as { serial: string }).serial])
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
      port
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

// ── POST /claim-batch ─────────────────────────────────────────────────────────

describe('AllocationServer POST /claim-batch', () => {
  let server: AllocationServer
  let port: number

  beforeEach(async () => {
    port = await findFreePort()
    server = new AllocationServer()
  })

  afterEach(async () => {
    await server.stop()
  })

  it('returns N devices atomically when all are free', async () => {
    await server.start(
      [
        { serial: 'emulator-5554', port: 7777 },
        { serial: 'emulator-5556', port: 7778 },
      ],
      port
    )
    const { status, body } = await call(port, 'POST', '/claim-batch', { count: 2 })
    expect(status).toBe(200)
    const devices = body as Array<{ serial: string; port: number }>
    expect(devices).toHaveLength(2)
    const serials = new Set(devices.map((d) => d.serial))
    expect(serials).toContain('emulator-5554')
    expect(serials).toContain('emulator-5556')
  })

  it('marks all batch-claimed devices as claimed in /status', async () => {
    await server.start(
      [
        { serial: 'emulator-5554', port: 7777 },
        { serial: 'emulator-5556', port: 7778 },
      ],
      port
    )
    await call(port, 'POST', '/claim-batch', { count: 2 })
    const { body } = await call(port, 'GET', '/status')
    const entries = body as Array<{ serial: string; claimed: boolean }>
    expect(entries.every((e) => e.claimed)).toBe(true)
  })

  it('returns 503 immediately when fewer than count devices are available (timeout=0)', async () => {
    await server.start(
      [
        { serial: 'emulator-5554', port: 7777 },
        { serial: 'emulator-5556', port: 7778 },
      ],
      port
    )
    await call(port, 'POST', '/claim') // consume one slot
    const { status, body } = await call(port, 'POST', '/claim-batch', { count: 2, timeout: 0 })
    expect(status).toBe(503)
    expect((body as { error: string }).error).toMatch(/No 2 devices available/)
  })

  it('returns 503 after timeout when not enough devices become available', async () => {
    await server.start(
      [
        { serial: 'emulator-5554', port: 7777 },
        { serial: 'emulator-5556', port: 7778 },
      ],
      port
    )
    await call(port, 'POST', '/claim')
    await call(port, 'POST', '/claim') // both occupied

    const start = Date.now()
    const { status } = await call(port, 'POST', '/claim-batch', { count: 2, timeout: 100 })
    expect(status).toBe(503)
    expect(Date.now() - start).toBeGreaterThanOrEqual(90)
  })

  it('resolves when enough devices are released', async () => {
    await server.start(
      [
        { serial: 'emulator-5554', port: 7777 },
        { serial: 'emulator-5556', port: 7778 },
      ],
      port
    )
    await call(port, 'POST', '/claim')
    await call(port, 'POST', '/claim')

    const pending = call(port, 'POST', '/claim-batch', { count: 2, timeout: 5_000 })
    await delay(50)

    await call(port, 'POST', '/release', { serial: 'emulator-5554' })
    await call(port, 'POST', '/release', { serial: 'emulator-5556' })

    const { status, body } = await pending
    expect(status).toBe(200)
    const devices = body as Array<{ serial: string }>
    expect(devices).toHaveLength(2)
  })

  it('batch waiter and single waiter are both served when enough devices are released', async () => {
    // 3 devices claimed; batch(2) + single(1) queued; releasing all 3 satisfies both.
    // With sequential HTTP releases each drainWaiters call sees at most 1 free device
    // until the third release, so the order is: single gets device A on first release,
    // then batch gets B+C on the second and third releases combined.
    await server.start(
      [
        { serial: 'emulator-5554', port: 7777 },
        { serial: 'emulator-5556', port: 7778 },
        { serial: 'emulator-5558', port: 7779 },
      ],
      port
    )
    await call(port, 'POST', '/claim')
    await call(port, 'POST', '/claim')
    await call(port, 'POST', '/claim')

    const batchPending = call(port, 'POST', '/claim-batch', { count: 2, timeout: 5_000 })
    const singlePending = call(port, 'POST', '/claim', { timeout: 5_000 })
    await delay(50)

    await call(port, 'POST', '/release', { serial: 'emulator-5554' })
    await call(port, 'POST', '/release', { serial: 'emulator-5556' })
    await call(port, 'POST', '/release', { serial: 'emulator-5558' })

    const [batchResult, singleResult] = await Promise.all([batchPending, singlePending])
    expect(batchResult.status).toBe(200)
    expect(batchResult.body as Array<unknown>).toHaveLength(2)
    expect(singleResult.status).toBe(200)
  })

  it('two concurrent batch claims for 1 device each do not deadlock', async () => {
    await server.start(
      [
        { serial: 'emulator-5554', port: 7777 },
        { serial: 'emulator-5556', port: 7778 },
      ],
      port
    )
    const [r1, r2] = await Promise.all([
      call(port, 'POST', '/claim-batch', { count: 1 }),
      call(port, 'POST', '/claim-batch', { count: 1 }),
    ])
    expect(r1!.status).toBe(200)
    expect(r2!.status).toBe(200)
    const serials = new Set([
      (r1!.body as Array<{ serial: string }>)[0]!.serial,
      (r2!.body as Array<{ serial: string }>)[0]!.serial,
    ])
    expect(serials.size).toBe(2)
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

// ── leases ────────────────────────────────────────────────────────────────────

describe('AllocationServer leases', () => {
  let server: AllocationServer
  let port: number

  beforeEach(async () => {
    port = await findFreePort()
    server = new AllocationServer()
  })

  afterEach(async () => {
    await server.stop()
  })

  it('a claim returns a lease id', async () => {
    await server.start([{ serial: 'emulator-5554', port: 7777 }], port)
    const { body } = await call(port, 'POST', '/claim')
    expect((body as { leaseId?: string }).leaseId).toMatch(/\w{8}-/)
  })

  it('a late release from an expired lease does not free the next holder', async () => {
    await server.start([{ serial: 'emulator-5554', port: 7777 }], port, 300)
    const first = (await call(port, 'POST', '/claim')).body as { leaseId: string }
    await delay(350) // lease expires
    const second = (await call(port, 'POST', '/claim')).body as { leaseId: string }
    expect(second.leaseId).not.toBe(first.leaseId)
    // Renew the new holder's lease so it cannot expire on a slow run before the checks below.
    await call(port, 'POST', '/heartbeat', { serial: 'emulator-5554', leaseId: second.leaseId })

    const late = await call(port, 'POST', '/release', { serial: 'emulator-5554', leaseId: first.leaseId })
    expect(late.status).toBe(409)
    const { body } = await call(port, 'GET', '/status')
    expect((body as Array<{ claimed: boolean }>)[0]!.claimed).toBe(true)

    const own = await call(port, 'POST', '/release', { serial: 'emulator-5554', leaseId: second.leaseId })
    expect(own.status).toBe(200)
  })

  it('a heartbeat with an expired lease is refused', async () => {
    await server.start([{ serial: 'emulator-5554', port: 7777 }], port, 50)
    const first = (await call(port, 'POST', '/claim')).body as { leaseId: string }
    await delay(80)
    await call(port, 'POST', '/claim')
    const { status } = await call(port, 'POST', '/heartbeat', { serial: 'emulator-5554', leaseId: first.leaseId })
    expect(status).toBe(404)
  })

  it('PoolClient.release() reports a lease lost during the test', async () => {
    const { PoolClient } = await import('../pool/PoolClient.js')
    await server.start([{ serial: 'emulator-5554', port: 7777 }], port, 50)
    const client = new PoolClient(port, 100)
    await client.claim()
    await delay(80) // lease expires before the first heartbeat
    await call(port, 'POST', '/claim') // another worker takes the device
    await delay(60) // the heartbeat is refused
    await expect(client.release('emulator-5554')).rejects.toThrow(/lease on emulator-5554 expired/)
  })
})

describe('AllocationServer with no devices', () => {
  let server: AllocationServer

  beforeEach(async () => {
    server = new AllocationServer()
    await server.start([], 0)
  })
  afterEach(() => server.stop())

  it('refuses a claim at once instead of waiting for a device', async () => {
    const started = Date.now()
    const res = await call(server.port, 'POST', '/claim', { timeout: 5_000 })
    expect(res).toEqual({ status: 503, body: { error: NO_DEVICES_ERROR } })
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  it('refuses a batch claim at once', async () => {
    const res = await call(server.port, 'POST', '/claim-batch', { count: 2, timeout: 5_000 })
    expect(res).toEqual({ status: 503, body: { error: NO_DEVICES_ERROR } })
  })
})

describe('AllocationServer daemon restarts', () => {
  let server: AllocationServer

  beforeEach(async () => {
    server = new AllocationServer()
    await server.start([{ serial: 'emulator-5554', port: 7777 }], 0)
  })
  afterEach(() => server.stop())

  it('restarts the daemon of a claimed device once for concurrent requests', async () => {
    const restarted: string[] = []
    server.setDaemonRestarter(async (d) => {
      await delay(20)
      restarted.push(d.serial)
    })
    const { body } = await call(server.port, 'POST', '/claim')
    const { leaseId } = body as { leaseId: string }
    const results = await Promise.all([
      call(server.port, 'POST', '/restart', { serial: 'emulator-5554', leaseId }),
      call(server.port, 'POST', '/restart', { serial: 'emulator-5554', leaseId }),
    ])
    expect(results.map((r) => r.status)).toEqual([200, 200])
    expect(restarted).toEqual(['emulator-5554'])
  })

  it('refuses a restart from a worker that does not hold the device', async () => {
    server.setDaemonRestarter(async () => {})
    expect((await call(server.port, 'POST', '/restart', { serial: 'emulator-5554' })).status).toBe(409)
  })

  it('refuses a restart when the run has no restarter, and reports a failed one', async () => {
    await call(server.port, 'POST', '/claim')
    expect((await call(server.port, 'POST', '/restart', { serial: 'emulator-5554' })).status).toBe(501)
    server.setDaemonRestarter(async () => {
      throw new Error('APK not installed')
    })
    expect(await call(server.port, 'POST', '/restart', { serial: 'emulator-5554' })).toEqual({
      status: 500,
      body: { error: 'APK not installed' },
    })
  })
})
