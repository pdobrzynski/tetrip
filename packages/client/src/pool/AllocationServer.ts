import { randomUUID } from 'crypto'
import http from 'http'

export interface PoolDevice {
  serial: string
  port: number
  name?: string
}

export const POOL_SERVER_DEFAULT_PORT = 7700
export const DEVICE_BASE_PORT = 7777

const DEFAULT_LEASE_TIMEOUT = 90_000

/** The claim error when the run started with no devices: tests that don't use one still run. */
export const NO_DEVICES_ERROR = 'This test needs a device; none is connected.'

interface PoolEntry extends PoolDevice {
  claimed: boolean
  /** Identifies the current claim, so a holder whose lease expired cannot release or renew the next one. */
  leaseId?: string
  leaseTimer?: ReturnType<typeof setTimeout>
  leaseExpiresAt?: number
}

/**
 * Lightweight HTTP allocation server that manages a fixed pool of Android
 * devices across Vitest worker processes.
 *
 * Start it in vitest.config.ts → globalSetup, stop it in teardown.
 * Workers use PoolClient to claim a device before connecting and release
 * it after disconnecting.
 *
 * Protocol (all bodies are JSON):
 *   POST /claim      { timeout?: number }                 → 200 PoolDevice & { leaseId } | 503 { error }
 *
 * The pool may be empty (`tetrip run` with no device connected): claims then
 * fail at once with NO_DEVICES_ERROR, so only the tests that use a device fail.
 *   POST /release    { serial: string, leaseId?: string } → 200 | 409 (the lease is no longer yours)
 *   POST /heartbeat  { serial: string, leaseId?: string } → 200 | 404 (lease lost)
 *   GET  /status                           → 200 Array<PoolDevice & { claimed, leaseExpiresAt? }>
 *   POST /restart    { serial: string, leaseId?: string } → 200 | 409 | 501 (no restarter) | 500 { error }
 *     The holder of a device whose daemon stopped asks for it to be started
 *     again (see setDaemonRestarter); concurrent requests share one restart.
 *
 * Lease expiry: each claim starts a countdown (default 90 s). Workers must
 * send periodic POST /heartbeat requests to renew the lease. If the worker
 * crashes without releasing, the device is automatically freed once the lease
 * expires so other workers are not blocked indefinitely.
 *
 * `leaseId` (returned by the claims, sent by PoolClient) is checked whenever it
 * is given: once a lease expired and the device went to another worker, the old
 * holder's late release or heartbeat is refused instead of freeing it.
 */
interface BatchWaiter {
  count: number
  give: (entries: PoolEntry[]) => void
  timer: ReturnType<typeof setTimeout>
}

export class AllocationServer {
  private entries: PoolEntry[] = []
  private waiters: Array<(entry: PoolEntry) => void> = []
  private batchWaiters: BatchWaiter[] = []
  private server!: http.Server
  private leaseTimeout = DEFAULT_LEASE_TIMEOUT
  private listeningPort = 0
  private restartDaemon: ((device: PoolDevice) => Promise<void>) | undefined
  private restarts = new Map<string, Promise<void>>()

  /** Actual TCP port the server is bound to. Valid only after `start()` resolves. */
  get port(): number {
    return this.listeningPort
  }

  /** How POST /restart starts a device's daemon again. Without one, restarts are refused (501). */
  setDaemonRestarter(restart: (device: PoolDevice) => Promise<void>): void {
    this.restartDaemon = restart
  }

  /**
   * Start the allocation server. Pass `listenPort = 0` to let the OS assign a
   * free port - useful in CI where multiple shards may run in parallel and a
   * fixed port collides. Read the actual port back from `port` after start.
   */
  async start(devices: PoolDevice[], listenPort = 0, leaseTimeout = DEFAULT_LEASE_TIMEOUT): Promise<void> {
    this.entries = devices.map((d) => ({ ...d, claimed: false }))
    this.leaseTimeout = leaseTimeout

    this.server = http.createServer((req, res) => {
      readBody(req)
        .then((body) => {
          if (req.method === 'POST' && req.url === '/claim') {
            this.handleClaim(body as { timeout?: number }, res)
          } else if (req.method === 'POST' && req.url === '/release') {
            this.handleRelease(body as { serial: string; leaseId?: string }, res)
          } else if (req.method === 'POST' && req.url === '/claim-batch') {
            this.handleClaimBatch(body as { count: number; timeout?: number }, res)
          } else if (req.method === 'POST' && req.url === '/heartbeat') {
            this.handleHeartbeat(body as { serial: string; leaseId?: string }, res)
          } else if (req.method === 'POST' && req.url === '/restart') {
            this.handleRestart(body as { serial: string; leaseId?: string }, res)
          } else if (req.method === 'GET' && req.url === '/status') {
            this.handleStatus(res)
          } else {
            res.writeHead(404).end()
          }
        })
        .catch(() => res.writeHead(400).end())
    })

    await new Promise<void>((resolve, reject) => {
      this.server.listen(listenPort, '127.0.0.1', () => {
        const addr = this.server.address()
        this.listeningPort = typeof addr === 'object' && addr !== null ? addr.port : listenPort
        resolve()
      })
      this.server.on('error', reject)
    })
  }

  async stop(): Promise<void> {
    for (const entry of this.entries) this.clearLease(entry)
    await new Promise<void>((resolve, reject) => {
      this.server.close((err) => (err ? reject(err) : resolve()))
    })
  }

  /** Marks `entry` claimed under a new lease. */
  private take(entry: PoolEntry): void {
    entry.claimed = true
    entry.leaseId = randomUUID()
    this.startLease(entry)
  }

  private startLease(entry: PoolEntry): void {
    this.clearLease(entry)
    entry.leaseExpiresAt = Date.now() + this.leaseTimeout
    entry.leaseTimer = setTimeout(() => {
      entry.leaseTimer = undefined
      entry.leaseExpiresAt = undefined
      entry.leaseId = undefined
      entry.claimed = false
      this.drainWaiters()
    }, this.leaseTimeout)
  }

  private clearLease(entry: PoolEntry): void {
    if (entry.leaseTimer) {
      clearTimeout(entry.leaseTimer)
      entry.leaseTimer = undefined
    }
    entry.leaseExpiresAt = undefined
  }

  private handleClaim({ timeout = 30_000 }: { timeout?: number }, res: http.ServerResponse): void {
    const deadline = Date.now() + timeout

    const respond = (status: number, body: object) => {
      if (res.writableEnded) return
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }

    if (this.entries.length === 0) {
      respond(503, { error: NO_DEVICES_ERROR })
      return
    }

    const tryNow = () => {
      const entry = this.entries.find((e) => !e.claimed)
      if (entry) {
        this.take(entry)
        respond(200, describe(entry))
        return
      }

      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        respond(503, { error: `No device available within ${timeout}ms` })
        return
      }

      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(give)
        if (idx !== -1) this.waiters.splice(idx, 1)
        respond(503, { error: `No device available within ${timeout}ms` })
      }, remaining)

      const give = (entry: PoolEntry) => {
        clearTimeout(timer)
        this.take(entry)
        respond(200, describe(entry))
      }

      this.waiters.push(give)
    }

    tryNow()
  }

  private handleClaimBatch(
    { count, timeout = 30_000 }: { count: number; timeout?: number },
    res: http.ServerResponse
  ): void {
    const deadline = Date.now() + timeout

    const respond = (status: number, body: object) => {
      if (res.writableEnded) return
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }

    if (this.entries.length === 0) {
      respond(503, { error: NO_DEVICES_ERROR })
      return
    }

    const tryNow = () => {
      const free = this.entries.filter((e) => !e.claimed)
      if (free.length >= count) {
        const batch = free.slice(0, count)
        for (const entry of batch) this.take(entry)
        respond(200, batch.map(describe))
        return
      }

      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        respond(503, { error: `No ${count} devices available within ${timeout}ms` })
        return
      }

      const timer = setTimeout(() => {
        const idx = this.batchWaiters.indexOf(waiter)
        if (idx !== -1) this.batchWaiters.splice(idx, 1)
        respond(503, { error: `No ${count} devices available within ${timeout}ms` })
      }, remaining)

      const waiter: BatchWaiter = {
        count,
        give: (entries: PoolEntry[]) => {
          clearTimeout(timer)
          for (const entry of entries) this.take(entry)
          respond(200, entries.map(describe))
        },
        timer,
      }

      this.batchWaiters.push(waiter)
    }

    tryNow()
  }

  private handleRelease({ serial, leaseId }: { serial: string; leaseId?: string }, res: http.ServerResponse): void {
    const entry = this.entries.find((e) => e.serial === serial)
    if (entry?.claimed && leaseId !== undefined && leaseId !== entry.leaseId) {
      res.writeHead(409).end()
      return
    }
    if (entry) {
      this.clearLease(entry)
      entry.leaseId = undefined
      entry.claimed = false
      this.drainWaiters()
    }
    res.writeHead(200).end()
  }

  private handleHeartbeat({ serial, leaseId }: { serial: string; leaseId?: string }, res: http.ServerResponse): void {
    const entry = this.entries.find(
      (e) => e.serial === serial && e.claimed && (leaseId === undefined || leaseId === e.leaseId)
    )
    if (!entry) {
      res.writeHead(404).end()
      return
    }
    this.startLease(entry)
    res.writeHead(200).end()
  }

  private handleRestart({ serial, leaseId }: { serial: string; leaseId?: string }, res: http.ServerResponse): void {
    const entry = this.entries.find((e) => e.serial === serial)
    if (!entry?.claimed || (leaseId !== undefined && leaseId !== entry.leaseId)) {
      res.writeHead(409).end()
      return
    }
    const restart = this.restartDaemon
    if (!restart) {
      res.writeHead(501).end()
      return
    }
    let running = this.restarts.get(serial)
    if (!running) {
      running = restart(describe(entry)).finally(() => this.restarts.delete(serial))
      this.restarts.set(serial, running)
    }
    running.then(
      () => res.writeHead(200).end(),
      (err: Error) => {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: err.message }))
      }
    )
  }

  private handleStatus(res: http.ServerResponse): void {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify(
        this.entries.map(({ serial, port, name, claimed, leaseExpiresAt }) => ({
          serial,
          port,
          name,
          claimed,
          leaseExpiresAt,
        }))
      )
    )
  }

  private drainWaiters(): void {
    let batchProgress = true
    while (batchProgress && this.batchWaiters.length > 0) {
      batchProgress = false
      for (let i = 0; i < this.batchWaiters.length; i++) {
        const bw = this.batchWaiters[i]!
        const free = this.entries.filter((e) => !e.claimed)
        if (free.length >= bw.count) {
          this.batchWaiters.splice(i, 1)
          const batch = free.slice(0, bw.count)
          for (const entry of batch) entry.claimed = true
          bw.give(batch)
          batchProgress = true
          break
        }
      }
    }

    while (this.waiters.length > 0) {
      const free = this.entries.find((e) => !e.claimed)
      if (!free) break
      free.claimed = true
      const waiter = this.waiters.shift()!
      waiter(free)
    }
  }
}

function describe(entry: PoolEntry): PoolDevice & { leaseId?: string } {
  return { serial: entry.serial, port: entry.port, name: entry.name, leaseId: entry.leaseId }
}

function readBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      try {
        resolve(chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString()) : {})
      } catch {
        resolve({})
      }
    })
    req.on('error', reject)
  })
}
