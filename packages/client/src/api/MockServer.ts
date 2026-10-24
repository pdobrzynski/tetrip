import http from 'http'
import type { AddressInfo, Socket } from 'net'
import { readFile } from 'fs/promises'
import { resolve, extname } from 'path'
import {
  MockResponse,
  RecordedRequest,
  RouteHandler,
  RouteOptions,
  Router,
  matchPattern,
  parsePattern,
} from './Router.js'

/** Bodies longer than this are cut in trace entries. */
const TRACE_BODY_LIMIT = 64 * 1024

/** One request/response pair, emitted for the trace. */
export interface NetworkEvent {
  method: string
  path: string
  status?: number
  matched: boolean
  durationMs: number
  requestBody?: string
  responseBody?: string
  /** `'disconnect'` / `'hang'` / `'offline'` when no response was sent. */
  failure?: string
}

/** Network conditions applied to every response (`setNetworkProfile()`, `goOffline()`). */
export interface MockConditions {
  /** Refuse every request by closing the connection, as if the device had no network. */
  offline: boolean
  /** Added before each response. */
  latencyMs: number
  /** Response bandwidth limit in kbit/s; 0 = unlimited. */
  downKbps: number
}

const NO_CONDITIONS: MockConditions = { offline: false, latencyMs: 0, downKbps: 0 }

type Waiter = { pattern: ReturnType<typeof parsePattern>; resolve: (r: RecordedRequest) => void }

/**
 * The HTTP server the app talks to in tests. Listens on 127.0.0.1 only; the
 * device reaches it through `adb reverse`. Routes and recorded requests are
 * per test - `reset()` clears them.
 */
export class MockServer {
  private readonly server: http.Server
  private readonly router = new Router()
  private readonly sockets = new Set<Socket>()
  private recorded: RecordedRequest[] = []
  /** Requests already returned by waitForRequest(), so a second wait gets the next one. */
  private readonly consumed = new Set<RecordedRequest>()
  private waiters: Waiter[] = []
  private conditions: MockConditions = { ...NO_CONDITIONS }

  /** Called for every request/response, for the trace. */
  onExchange: (event: NetworkEvent) => void = () => {}

  private constructor() {
    this.server = http.createServer((req, res) => void this.handle(req, res))
    this.server.on('connection', (socket) => {
      this.sockets.add(socket)
      socket.on('close', () => this.sockets.delete(socket))
    })
  }

  static async start(): Promise<MockServer> {
    const mock = new MockServer()
    await new Promise<void>((resolveListen, reject) => {
      mock.server.once('error', reject)
      mock.server.listen(0, '127.0.0.1', () => resolveListen())
    })
    return mock
  }

  get port(): number {
    return (this.server.address() as AddressInfo).port
  }

  route(spec: string, handler: RouteHandler, options?: RouteOptions): void {
    this.router.add(spec, handler, options)
  }

  requests(): RecordedRequest[] {
    return [...this.recorded]
  }

  unmatched(): RecordedRequest[] {
    return this.recorded.filter((r) => !r.matched)
  }

  setConditions(conditions: Partial<MockConditions>): void {
    this.conditions = { ...this.conditions, ...conditions }
  }

  get currentConditions(): MockConditions {
    return { ...this.conditions }
  }

  /**
   * Resolves with the first matching request not yet returned by an earlier
   * call - one already received, or the next one to arrive.
   */
  waitForRequest(spec: string): { promise: Promise<RecordedRequest>; cancel: () => void } {
    const pattern = parsePattern(spec)
    const found = this.recorded.find((r) => !this.consumed.has(r) && matchPattern(pattern, r.method, r.path))
    if (found) {
      this.consumed.add(found)
      return { promise: Promise.resolve(found), cancel: () => {} }
    }
    let waiter!: Waiter
    const promise = new Promise<RecordedRequest>((resolveWait) => {
      waiter = { pattern, resolve: resolveWait }
      this.waiters.push(waiter)
    })
    return { promise, cancel: () => (this.waiters = this.waiters.filter((w) => w !== waiter)) }
  }

  /** Clears routes, recorded requests and conditions, and drops hanging connections - between tests. */
  reset(): void {
    this.router.clear()
    this.recorded = []
    this.consumed.clear()
    this.waiters = []
    this.conditions = { ...NO_CONDITIONS }
    for (const socket of this.sockets) socket.destroy()
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy()
    await new Promise<void>((r) => this.server.close(() => r()))
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const startedAt = Date.now()
    const body = await readBody(req)
    const url = new URL(req.url ?? '/', 'http://localhost')
    const method = (req.method ?? 'GET').toUpperCase()
    const headers: Record<string, string> = {}
    for (const [k, v] of Object.entries(req.headers))
      if (v !== undefined) headers[k] = Array.isArray(v) ? v.join(', ') : v

    const conditions = this.conditions
    if (conditions.offline) {
      req.socket.destroy()
      this.onExchange({ method, path: url.pathname, matched: true, durationMs: 0, failure: 'offline' })
      return
    }

    const route = this.router.take(method, url.pathname)
    const recorded: RecordedRequest = {
      method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      params: route?.params ?? {},
      headers,
      body,
      json() {
        return JSON.parse(body) as unknown
      },
      matched: route !== null,
      at: startedAt,
    }
    this.recorded.push(recorded)
    this.notifyWaiters(recorded)

    const response: MockResponse = route
      ? typeof route.handler === 'function'
        ? await route.handler(recorded)
        : route.handler
      : { status: 501, json: { error: `moblight: no route for ${method} ${url.pathname}` } }

    const delay = (response.delayMs ?? 0) + conditions.latencyMs
    if (delay > 0) await new Promise((r) => setTimeout(r, delay))

    const exchange = (extra: Partial<NetworkEvent>) =>
      this.onExchange({
        method,
        path: url.pathname,
        matched: recorded.matched,
        durationMs: Date.now() - startedAt,
        ...(body && { requestBody: body.slice(0, TRACE_BODY_LIMIT) }),
        ...extra,
      })

    if (response.fail === 'disconnect') {
      req.socket.destroy()
      exchange({ failure: 'disconnect' })
      return
    }
    if (response.fail === 'hang') {
      exchange({ failure: 'hang' })
      return
    }

    const { payload, contentType } = await responsePayload(response)
    const status = response.status ?? 200
    recorded.status = status
    res.writeHead(status, {
      ...(contentType && { 'content-type': contentType }),
      'content-length': String(payload.length),
      ...response.headers,
    })
    await writeThrottled(res, payload, conditions.downKbps)
    exchange({ status, responseBody: payload.subarray(0, TRACE_BODY_LIMIT).toString('utf8') })
  }

  private notifyWaiters(request: RecordedRequest): void {
    const waiter = this.waiters.find((w) => matchPattern(w.pattern, request.method, request.path))
    if (!waiter) return
    this.waiters = this.waiters.filter((w) => w !== waiter)
    this.consumed.add(request)
    waiter.resolve(request)
  }
}

async function readBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

async function responsePayload(response: MockResponse): Promise<{ payload: Buffer; contentType?: string }> {
  if (response.json !== undefined) {
    return { payload: Buffer.from(JSON.stringify(response.json)), contentType: 'application/json' }
  }
  if (response.file !== undefined) {
    const path = resolve(process.cwd(), response.file)
    const contentType = extname(path) === '.json' ? 'application/json' : 'application/octet-stream'
    return { payload: await readFile(path), contentType }
  }
  if (response.body !== undefined) {
    return {
      payload: Buffer.isBuffer(response.body) ? response.body : Buffer.from(response.body),
      contentType: 'text/plain',
    }
  }
  return { payload: Buffer.alloc(0) }
}

/** Writes `payload` at `kbps` kbit/s (all at once when 0). */
async function writeThrottled(res: http.ServerResponse, payload: Buffer, kbps: number): Promise<void> {
  if (kbps <= 0 || payload.length === 0) {
    res.end(payload)
    return
  }
  const bytesPerTick = Math.max(1, Math.floor((kbps * 1000) / 8 / 10))
  for (let i = 0; i < payload.length; i += bytesPerTick) {
    if (res.destroyed) return
    res.write(payload.subarray(i, i + bytesPerTick))
    await new Promise((r) => setTimeout(r, 100))
  }
  res.end()
}
