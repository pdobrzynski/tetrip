import http from 'http'

export interface ClaimedDevice {
  serial: string
  port: number
  name?: string
}

/**
 * HTTP client used by the `device` fixture to claim and release devices
 * from the AllocationServer running in the Vitest global setup process.
 */
export class PoolClient {
  constructor(private readonly serverPort: number) {}

  /**
   * Claim the next available device. Blocks until one is free or `timeout` elapses.
   * Throws if the server returns an error (no devices available, server down, etc.).
   */
  async claim(timeout = 30_000): Promise<ClaimedDevice> {
    const body = await poolRequest(this.serverPort, 'POST', '/claim', { timeout })
    if (!body.serial) throw new Error(body.error ?? 'Failed to claim device from pool')
    return body as ClaimedDevice
  }

  /** Release a previously claimed device back to the pool. */
  async release(serial: string): Promise<void> {
    await poolRequest(this.serverPort, 'POST', '/release', { serial })
  }

  /** Debug: snapshot of every device's current state. */
  async status(): Promise<Array<ClaimedDevice & { claimed: boolean }>> {
    return poolRequest(this.serverPort, 'GET', '/status', null)
  }
}

// ── HTTP helper ───────────────────────────────────────────────────────────────

function poolRequest(
  port: number,
  method: string,
  path: string,
  body: object | null
): Promise<any> {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? JSON.stringify(body) : null

    const options: http.RequestOptions = {
      hostname: '127.0.0.1',
      port,
      path,
      method,
      headers: payload
        ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
        : {},
    }

    const req = http.request(options, res => {
      const chunks: Buffer[] = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => {
        try {
          const parsed = chunks.length > 0
            ? JSON.parse(Buffer.concat(chunks).toString())
            : {}
          if (res.statusCode && res.statusCode >= 400) {
            reject(new Error(parsed.error ?? `Pool server returned HTTP ${res.statusCode}`))
          } else {
            resolve(parsed)
          }
        } catch (e) {
          reject(e)
        }
      })
    })

    req.on('error', err =>
      reject(new Error(`Could not reach pool server on port ${port}: ${err.message}`))
    )

    if (payload) req.write(payload)
    req.end()
  })
}
