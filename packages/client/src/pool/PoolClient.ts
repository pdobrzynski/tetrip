import http from 'http'

export interface ClaimedDevice {
  serial: string
  port: number
  name?: string
  leaseId?: string
}

const HEARTBEAT_INTERVAL = 5_000

/**
 * HTTP client used by the `device` fixture to claim and release devices
 * from the AllocationServer running in the Vitest global setup process.
 *
 * Heartbeating: claim() automatically starts a background interval that
 * renews the server-side lease every 5 s. release() cancels it. If the
 * worker process crashes the interval stops naturally and the server
 * auto-releases the device once the lease expires.
 *
 * A heartbeat the server refuses means the lease expired and the device may
 * already belong to another worker; release() then fails with that error
 * instead of freeing the device under them.
 */
export class PoolClient {
  private heartbeatTimers = new Map<string, ReturnType<typeof setInterval>>()
  private leases = new Map<string, string | undefined>()
  private lostLeases = new Set<string>()

  constructor(
    private readonly serverPort: number,
    private readonly heartbeatMs = HEARTBEAT_INTERVAL
  ) {}

  /**
   * Claim the next available device. Blocks until one is free or `timeout` elapses.
   * Throws if the server returns an error (no devices available, server down, etc.).
   * Starts a background heartbeat to keep the lease alive until release() is called.
   */
  async claim(timeout = 30_000): Promise<ClaimedDevice> {
    const body = await poolRequest<{ serial?: string; error?: string; port?: number; name?: string }>(
      this.serverPort,
      'POST',
      '/claim',
      { timeout }
    )
    if (!body.serial) throw new Error(body.error ?? 'Failed to claim device from pool')
    const device = body as ClaimedDevice
    this.startHeartbeat(device)
    return device
  }

  /**
   * Atomically claim `count` devices. The server only responds once ALL `count`
   * devices are simultaneously available - preventing the deadlock that would
   * occur if two workers each claimed one device while waiting for a second.
   * Starts heartbeats for all claimed devices.
   */
  async claimBatch(count: number, timeout = 30_000): Promise<ClaimedDevice[]> {
    const body = await poolRequest<ClaimedDevice[] | { error?: string }>(this.serverPort, 'POST', '/claim-batch', {
      count,
      timeout,
    })
    if (!Array.isArray(body))
      throw new Error((body as { error?: string }).error ?? 'Failed to claim device batch from pool')
    for (const device of body) this.startHeartbeat(device)
    return body
  }

  /**
   * Release a previously claimed device back to the pool. Cancels the heartbeat.
   * Throws when the lease was lost while the device was held.
   */
  async release(serial: string): Promise<void> {
    this.stopHeartbeat(serial)
    const leaseId = this.leases.get(serial)
    this.leases.delete(serial)
    if (this.lostLeases.delete(serial)) {
      throw new Error(
        `[tetrip] The pool lease on ${serial} expired while this test held it (no heartbeat for too long); ` +
          'another worker may have used the device at the same time.'
      )
    }
    await poolRequest<void>(this.serverPort, 'POST', '/release', { serial, leaseId })
  }

  /**
   * Asks `tetrip run` to start the daemon on a claimed device again, after it
   * stopped. Resolves once it answers; rejects when it could not be started
   * or the run has no way to (`status` 501).
   */
  async restartDaemon(serial: string): Promise<void> {
    await poolRequest<void>(this.serverPort, 'POST', '/restart', { serial, leaseId: this.leases.get(serial) })
  }

  /** Debug: snapshot of every device's current state. */
  async status(): Promise<Array<ClaimedDevice & { claimed: boolean; leaseExpiresAt?: number }>> {
    return poolRequest<Array<ClaimedDevice & { claimed: boolean; leaseExpiresAt?: number }>>(
      this.serverPort,
      'GET',
      '/status',
      null
    )
  }

  private startHeartbeat({ serial, leaseId }: ClaimedDevice): void {
    this.leases.set(serial, leaseId)
    const timer = setInterval(() => {
      poolRequest<void>(this.serverPort, 'POST', '/heartbeat', { serial, leaseId }).catch((err: Error) => {
        // 404: the server no longer holds this lease. Anything else (server busy, restarting) is retried.
        if ((err as { status?: number }).status === 404) {
          this.lostLeases.add(serial)
          this.stopHeartbeat(serial)
        }
      })
    }, this.heartbeatMs)
    timer.unref()
    this.heartbeatTimers.set(serial, timer)
  }

  private stopHeartbeat(serial: string): void {
    const timer = this.heartbeatTimers.get(serial)
    if (timer) {
      clearInterval(timer)
      this.heartbeatTimers.delete(serial)
    }
  }
}

function poolRequest<T>(port: number, method: string, path: string, body: object | null): Promise<T> {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? JSON.stringify(body) : null

    const options: http.RequestOptions = {
      hostname: '127.0.0.1',
      port,
      path,
      method,
      headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {},
    }

    const req = http.request(options, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        try {
          const parsed = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString()) : {}
          if (res.statusCode && res.statusCode >= 400) {
            reject(
              Object.assign(new Error(parsed.error ?? `Pool server returned HTTP ${res.statusCode}`), {
                status: res.statusCode,
              })
            )
          } else {
            resolve(parsed)
          }
        } catch (e) {
          reject(e)
        }
      })
    })

    req.on('error', (err) => reject(new Error(`Could not reach pool server on port ${port}: ${err.message}`)))

    if (payload) req.write(payload)
    req.end()
  })
}
