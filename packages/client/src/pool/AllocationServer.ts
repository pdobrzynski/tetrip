import http from 'http'

// ── Public types ──────────────────────────────────────────────────────────────

export interface PoolDevice {
  serial: string
  port: number
  name?: string
}

export const POOL_SERVER_DEFAULT_PORT = 7700
export const DEVICE_BASE_PORT        = 7777

// ── Internal state ────────────────────────────────────────────────────────────

interface PoolEntry extends PoolDevice {
  claimed: boolean
}

// ── Server ────────────────────────────────────────────────────────────────────

/**
 * Lightweight HTTP allocation server that manages a fixed pool of Android
 * devices across Vitest worker processes.
 *
 * Start it in vitest.config.ts → globalSetup, stop it in teardown.
 * Workers use PoolClient to claim a device before connecting and release
 * it after disconnecting.
 *
 * Protocol (all bodies are JSON):
 *   POST /claim   { timeout?: number }  → 200 PoolDevice | 503 { error }
 *   POST /release { serial: string }    → 200
 *   GET  /status                        → 200 Array<PoolDevice & { claimed }>
 */
export class AllocationServer {
  private entries: PoolEntry[] = []
  private waiters: Array<(entry: PoolEntry) => void> = []
  private server!: http.Server

  async start(devices: PoolDevice[], listenPort = POOL_SERVER_DEFAULT_PORT): Promise<void> {
    this.entries = devices.map(d => ({ ...d, claimed: false }))

    this.server = http.createServer((req, res) => {
      readBody(req).then(body => {
        if (req.method === 'POST' && req.url === '/claim') {
          this.handleClaim(body as { timeout?: number }, res)
        } else if (req.method === 'POST' && req.url === '/release') {
          this.handleRelease(body as { serial: string }, res)
        } else if (req.method === 'GET' && req.url === '/status') {
          this.handleStatus(res)
        } else {
          res.writeHead(404).end()
        }
      }).catch(() => res.writeHead(400).end())
    })

    await new Promise<void>((resolve, reject) => {
      this.server.listen(listenPort, '127.0.0.1', resolve as () => void)
      this.server.on('error', reject)
    })
  }

  async stop(): Promise<void> {
    // Remaining waiters have their own deadline timers — they'll self-resolve with 503.
    await new Promise<void>((resolve, reject) => {
      this.server.close(err => (err ? reject(err) : resolve()))
    })
  }

  // ── Request handlers ────────────────────────────────────────────────────────

  private handleClaim({ timeout = 30_000 }: { timeout?: number }, res: http.ServerResponse): void {
    const deadline = Date.now() + timeout

    const respond = (status: number, body: object) => {
      if (res.writableEnded) return
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }

    const tryNow = () => {
      const entry = this.entries.find(e => !e.claimed)
      if (entry) {
        entry.claimed = true
        respond(200, { serial: entry.serial, port: entry.port, name: entry.name })
        return
      }

      // No device free — queue a waiter with its own deadline timer so it
      // cleans itself up rather than waiting forever.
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
        respond(200, { serial: entry.serial, port: entry.port, name: entry.name })
      }

      this.waiters.push(give)
    }

    tryNow()
  }

  private handleRelease({ serial }: { serial: string }, res: http.ServerResponse): void {
    const entry = this.entries.find(e => e.serial === serial)
    if (entry) {
      entry.claimed = false
      // Hand the newly freed device to the oldest waiter, if any.
      this.drainWaiters()
    }
    res.writeHead(200).end()
  }

  private handleStatus(res: http.ServerResponse): void {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(
      this.entries.map(({ serial, port, name, claimed }) => ({ serial, port, name, claimed }))
    ))
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  /**
   * Pairs available devices with queued waiters, FIFO.
   * Called after every release so no waiter sits waiting unnecessarily.
   */
  private drainWaiters(): void {
    while (this.waiters.length > 0) {
      const free = this.entries.find(e => !e.claimed)
      if (!free) break
      free.claimed = true
      const waiter = this.waiters.shift()!
      waiter(free)
    }
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function readBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      try { resolve(chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString()) : {}) }
      catch { resolve({}) }
    })
    req.on('error', reject)
  })
}
