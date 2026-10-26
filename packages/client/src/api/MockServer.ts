import http from 'http'
import https from 'https'
import net from 'net'
import type { AddressInfo, Socket } from 'net'
import tls from 'tls'
import zlib from 'zlib'
import { readFile } from 'fs/promises'
import { resolve, extname } from 'path'
import type { CertificateAuthority } from './CertificateAuthority.js'
import type { ConnectionOwners } from './ConnectionOwners.js'
import {
  MockResponse,
  RecordedRequest,
  RecordedResponse,
  RouteHandler,
  RouteOptions,
  Router,
  hostMatches,
  matchPattern,
  parsePattern,
} from './Router.js'

/** Bodies longer than this are cut in trace entries. */
export const TRACE_BODY_LIMIT = 64 * 1024

/** Shown in traces in place of credentials. */
const MASKED = '••••••'
const SECRET_HEADERS = new Set(['authorization', 'proxy-authorization', 'cookie', 'set-cookie'])

/** One request/response pair, emitted for the trace. */
export interface NetworkEvent {
  method: string
  /** Host the app addressed (`api.example.com`; `localhost:8765` for the mock server itself). */
  host?: string
  path: string
  /** The query string, `?page=2` - absent without one. */
  query?: string
  /** When the request arrived (ms since epoch). */
  at?: number
  /** The app that sent it (its package), when the mock server tells apps apart - see identifyApps(). */
  app?: string
  /** Sent by an app other than the ones the test launched (proxy mode). */
  otherApp?: boolean
  /**
   * - `'mocked'`      - answered by a route (or failed for want of one)
   * - `'inspected'`   - decrypted and forwarded to the real server (`api.proxy.inspect`)
   * - `'passthrough'` - another host, tunnelled unread: only the host is known
   * - `'test'`        - sent by the test itself (the `request` fixture), not the app
   */
  traffic?: 'mocked' | 'inspected' | 'passthrough' | 'test'
  status?: number
  matched: boolean
  durationMs: number
  /** Size of the response body. */
  bytes?: number
  requestHeaders?: Record<string, string>
  responseHeaders?: Record<string, string>
  requestBody?: string
  responseBody?: string
  /**
   * `'disconnect'` / `'hang'` / `'offline'` when no response was sent;
   * `'stray'` when it arrived between tests and was dropped (see `MockServer.quarantined`);
   * `'untrusted'` when the app rejected moblight's certificate for the host.
   */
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

/** Proxy mode: the device's HTTP proxy points at the mock server. */
export interface ProxyOptions {
  /** Hosts the mock server answers for - with the routes' own hosts. A request no route matches fails the test. */
  hosts: string[]
  /** Hosts decrypted and forwarded to the real server, so their requests appear in traces with their content. */
  inspect: string[]
  ca: CertificateAuthority
}

const NO_CONDITIONS: MockConditions = { offline: false, latencyMs: 0, downKbps: 0 }

type RequestFilter = (request: RecordedRequest) => boolean

type Waiter = { pattern: ReturnType<typeof parsePattern>; match?: RequestFilter; resolve: (r: RecordedRequest) => void }

function matchesWaiter(waiter: Omit<Waiter, 'resolve'>, request: RecordedRequest): boolean {
  return (
    matchPattern(waiter.pattern, request.method, request.path, request.query, request.host) !== null &&
    (!waiter.match || waiter.match(request))
  )
}

/** Where a request is headed, by how it reached the server. */
type Target =
  | { via: 'direct'; host: string }
  | { via: 'proxy'; scheme: 'http' | 'https'; host: string; hostname: string; port: number }

/**
 * The HTTP server the app talks to in tests. Listens on 127.0.0.1 only; the
 * device reaches it through `adb reverse`. Routes and recorded requests are
 * per test - `reset()` clears them.
 *
 * With proxy mode it is also the device's HTTP(S) proxy: requests to the
 * mocked hosts are decrypted (with a certificate from moblight's CA) and
 * answered by the routes, inspected hosts are decrypted and forwarded, and
 * everything else is tunnelled through unread.
 */
export class MockServer {
  private readonly server: http.Server
  private readonly router = new Router()
  private readonly sockets = new Set<Socket>()
  /** The CONNECT target behind each decrypted TLS socket. */
  private readonly tunnels = new WeakMap<Socket, { host: string; hostname: string; port: number }>()
  private recorded: RecordedRequest[] = []
  /** Requests already returned by waitForRequest(), so a second wait gets the next one. */
  private readonly consumed = new Set<RecordedRequest>()
  private waiters: Waiter[] = []
  private conditions: MockConditions = { ...NO_CONDITIONS }
  /** Hosts whose decrypted connection the app broke off - it does not trust moblight's CA. */
  private readonly untrusted = new Set<string>()

  /**
   * While true, requests are dropped - the connection is closed - and not
   * recorded. Set between tests: the previous test's app is still running, and
   * the retries of the connections reset() dropped would land in the next test.
   */
  quarantined = false

  /** Called for every request/response, for the trace. */
  onExchange: (event: NetworkEvent) => void = () => {}

  /** Tells which app opened each connection, once identifyApps() was called. */
  private owners: ConnectionOwners | null = null
  /** The app behind each connection (a decrypted tunnel shares its raw socket's). */
  private readonly socketOwners = new WeakMap<Socket, Promise<string | null>>()

  /** Reports an exchange - once its app is known, when the mock server tells apps apart. */
  private emit(event: NetworkEvent, socket: Socket): void {
    const at = Date.now() - event.durationMs
    const owner = this.socketOwners.get(socket)
    if (!owner) {
      this.onExchange({ ...event, at })
      return
    }
    void owner.then((app) => this.onExchange({ ...event, at, ...(app && { app }) }))
  }

  /**
   * Tags each exchange with the app that sent it - with proxy mode the
   * device's other apps use the proxy too.
   */
  identifyApps(owners: ConnectionOwners): void {
    this.owners ??= owners
  }

  /** Proxy mode's settings, or null when the mock server only serves direct requests. */
  private proxy: ProxyOptions | null = null

  private constructor() {
    this.server = http.createServer((req, res) => void this.handle(req, res))
    this.server.on('connection', (socket: Socket) => {
      this.sockets.add(socket)
      // A decrypted tunnel arrives here too; it is given its raw socket's owner in connect().
      if (this.owners && !(socket instanceof tls.TLSSocket))
        this.socketOwners.set(socket, this.owners.ownerOfNewConnection())
      socket.on('close', () => this.sockets.delete(socket))
    })
    this.server.on(
      'connect',
      (req: http.IncomingMessage, socket: Socket, head: Buffer) => void this.connect(req, socket, head)
    )
  }

  static async start(proxy?: ProxyOptions): Promise<MockServer> {
    const mock = new MockServer()
    mock.proxy = proxy ?? null
    await new Promise<void>((resolveListen, reject) => {
      mock.server.once('error', reject)
      mock.server.listen(0, '127.0.0.1', () => resolveListen())
    })
    return mock
  }

  get port(): number {
    return (this.server.address() as AddressInfo).port
  }

  get proxyMode(): boolean {
    return this.proxy !== null
  }

  /** Switches proxy mode on (with these settings) or off - per test, as the test file asks. */
  configureProxy(proxy: ProxyOptions | null): void {
    this.proxy = proxy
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

  /** Hosts the app refused moblight's certificate for, in this test. */
  untrustedHosts(): string[] {
    return [...this.untrusted]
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
  waitForRequest(spec: string, match?: RequestFilter): { promise: Promise<RecordedRequest>; cancel: () => void } {
    const filter = { pattern: parsePattern(spec), match }
    const found = this.recorded.find((r) => !this.consumed.has(r) && matchesWaiter(filter, r))
    if (found) {
      this.consumed.add(found)
      return { promise: Promise.resolve(found), cancel: () => {} }
    }
    let waiter!: Waiter
    const promise = new Promise<RecordedRequest>((resolveWait) => {
      waiter = { ...filter, resolve: resolveWait }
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
    this.untrusted.clear()
    for (const socket of this.sockets) socket.destroy()
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy()
    await new Promise<void>((r) => this.server.close(() => r()))
  }

  /** Requests to these hosts are answered by the routes. */
  private mocks(host: string): boolean {
    if (!this.proxy) return false
    return [...this.proxy.hosts, ...this.router.hosts()].some((h) => hostMatches(h, host))
  }

  /** Requests to these hosts are decrypted: the mocked hosts and the inspected ones. */
  private decrypts(host: string): boolean {
    return this.mocks(host) || (this.proxy?.inspect.some((h) => hostMatches(h, host)) ?? false)
  }

  /** CONNECT - an HTTPS request through the proxy. */
  private async connect(req: http.IncomingMessage, socket: Socket, head: Buffer): Promise<void> {
    const { hostname, port } = splitHostPort(req.url ?? '', 443)
    const host = port === 443 ? hostname : `${hostname}:${port}`
    socket.on('error', () => socket.destroy())
    if (!this.proxy) {
      socket.end('HTTP/1.1 405 Method Not Allowed\r\n\r\n')
      return
    }
    if (!this.decrypts(host)) {
      this.emit({ method: 'CONNECT', host, path: '', traffic: 'passthrough', matched: true, durationMs: 0 }, socket)
      const upstream = net.connect(port, hostname, () => {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        if (head.length) upstream.write(head)
        upstream.pipe(socket)
        socket.pipe(upstream)
      })
      upstream.on('error', () => socket.destroy())
      socket.on('close', () => upstream.destroy())
      return
    }
    const context = await this.proxy.ca.contextFor(hostname)
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    if (head.length) socket.unshift(head)
    const secure = new tls.TLSSocket(socket, { isServer: true, secureContext: context })
    this.tunnels.set(secure, { host, hostname, port })
    const owner = this.socketOwners.get(socket)
    if (owner) this.socketOwners.set(secure, owner)
    secure.on('error', (err: Error) => {
      // The app broke off the handshake: it does not trust moblight's CA (or pins the real certificate).
      if (/certificate|unknown ca|alert/i.test(err.message) && !this.untrusted.has(host)) {
        this.untrusted.add(host)
        this.emit(
          {
            method: 'CONNECT',
            host,
            path: '',
            traffic: 'mocked',
            matched: true,
            durationMs: 0,
            failure: 'untrusted',
          },
          socket
        )
      }
      secure.destroy()
    })
    this.server.emit('connection', secure)
  }

  private targetOf(req: http.IncomingMessage): Target {
    const tunnel = this.tunnels.get(req.socket)
    if (tunnel) return { via: 'proxy', scheme: 'https', ...tunnel }
    if (this.proxy && /^http:\/\//i.test(req.url ?? '')) {
      const url = new URL(req.url!)
      return { via: 'proxy', scheme: 'http', host: url.host, hostname: url.hostname, port: Number(url.port) || 80 }
    }
    return { via: 'direct', host: req.headers.host ?? 'localhost' }
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const startedAt = Date.now()
    const target = this.targetOf(req)
    if (target.via === 'proxy' && !this.decrypts(target.host)) {
      this.passthrough(req, res, target, startedAt)
      return
    }
    const body = await readBody(req)
    const url = new URL(req.url ?? '/', 'http://localhost')
    const method = (req.method ?? 'GET').toUpperCase()
    const headers: Record<string, string> = {}
    for (const [k, v] of Object.entries(req.headers))
      if (v !== undefined) headers[k] = Array.isArray(v) ? v.join(', ') : v
    const scheme = target.via === 'proxy' ? target.scheme : 'http'
    const traffic: NetworkEvent['traffic'] = target.via === 'proxy' && !this.mocks(target.host) ? 'inspected' : 'mocked'
    const base = { method, host: target.host, path: url.pathname, ...(url.search && { query: url.search }), traffic }

    if (this.quarantined) {
      req.socket.destroy()
      this.emit({ ...base, matched: true, durationMs: 0, failure: 'stray' }, req.socket)
      return
    }

    const conditions = this.conditions
    if (conditions.offline) {
      req.socket.destroy()
      this.emit({ ...base, matched: true, durationMs: 0, failure: 'offline' }, req.socket)
      return
    }

    let respond!: (response: Pick<RecordedResponse, 'status' | 'body'> | null) => void
    const recorded: RecordedRequest = {
      method,
      host: target.host,
      scheme,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      params: {},
      headers,
      body,
      json() {
        return JSON.parse(body) as unknown
      },
      matched: false,
      at: startedAt,
      response: new Promise((r) => {
        respond = (answer) =>
          r(answer && { ...answer, json: () => JSON.parse(answer.body) as unknown, request: recorded })
      }),
    }
    const route = this.router.take(recorded)
    if (route) {
      recorded.params = route.params
      recorded.matched = true
    }
    // An inspected host's requests go to the real server unless a route answers them.
    if (!route && traffic === 'inspected') recorded.matched = true
    this.recorded.push(recorded)
    this.notifyWaiters(recorded)

    const exchange = (extra: Partial<NetworkEvent>) =>
      this.emit(
        {
          ...base,
          matched: recorded.matched,
          durationMs: Date.now() - startedAt,
          requestHeaders: maskHeaders(headers),
          ...(body && { requestBody: body.slice(0, TRACE_BODY_LIMIT) }),
          ...extra,
        },
        req.socket
      )

    if (!route && traffic === 'inspected' && target.via === 'proxy') {
      const answer = await this.forward(req, res, target, body).catch((err: Error) => {
        res.destroy()
        return { failure: err.message }
      })
      if ('failure' in answer) {
        exchange({ failure: answer.failure })
        respond(null)
        return
      }
      exchange({
        status: answer.status,
        bytes: answer.body.length,
        responseHeaders: maskHeaders(answer.headers),
        responseBody: answer.text.slice(0, TRACE_BODY_LIMIT),
      })
      recorded.status = answer.status
      respond({ status: answer.status, body: answer.text })
      return
    }

    const response: MockResponse = route
      ? typeof route.handler === 'function'
        ? await route.handler(recorded)
        : route.handler
      : { status: 501, json: { error: `moblight: no route for ${method} ${target.host}${url.pathname}` } }

    const delay = (response.delayMs ?? 0) + conditions.latencyMs
    if (delay > 0) await new Promise((r) => setTimeout(r, delay))

    if (response.fail === 'disconnect') {
      req.socket.destroy()
      exchange({ failure: 'disconnect' })
      respond(null)
      return
    }
    if (response.fail === 'hang') {
      exchange({ failure: 'hang' })
      respond(null)
      return
    }

    const { payload, contentType } = await responsePayload(response)
    const status = response.status ?? 200
    recorded.status = status
    const responseHeaders = {
      ...(contentType && { 'content-type': contentType }),
      'content-length': String(payload.length),
      ...response.headers,
    }
    res.writeHead(status, responseHeaders)
    await writeThrottled(res, payload, conditions.downKbps)
    const responseBody = payload.toString('utf8')
    exchange({
      status,
      bytes: payload.length,
      responseHeaders: maskHeaders(responseHeaders),
      responseBody: responseBody.slice(0, TRACE_BODY_LIMIT),
    })
    respond({ status, body: responseBody })
  }

  /** Sends an inspected host's request on to the real server and relays the answer. */
  private forward(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    target: Extract<Target, { via: 'proxy' }>,
    body: string
  ): Promise<{ status: number; headers: Record<string, string>; body: Buffer; text: string }> {
    const client = target.scheme === 'https' ? https : http
    return new Promise((resolveForward, reject) => {
      const upstream = client.request(
        {
          host: target.hostname,
          port: target.port,
          method: req.method,
          path: target.scheme === 'https' ? req.url : new URL(req.url!).pathname + new URL(req.url!).search,
          headers: req.headers,
          servername: target.hostname,
        },
        (answer) => {
          const chunks: Buffer[] = []
          answer.on('data', (c: Buffer) => chunks.push(c))
          answer.on('error', reject)
          answer.on('end', () => {
            const raw = Buffer.concat(chunks)
            const headers = flatHeaders(answer.headers)
            res.writeHead(answer.statusCode ?? 502, answer.headers)
            res.end(raw)
            resolveForward({ status: answer.statusCode ?? 502, headers, body: raw, text: decodeBody(raw, headers) })
          })
        }
      )
      upstream.on('error', reject)
      upstream.end(body)
    })
  }

  /** A plain-HTTP request through the proxy to a host moblight does not mock: relayed unchanged. */
  private passthrough(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    target: Extract<Target, { via: 'proxy' }>,
    startedAt: number
  ): void {
    const url = new URL(req.url!)
    const upstream = http.request(
      {
        host: target.hostname,
        port: target.port,
        method: req.method,
        path: url.pathname + url.search,
        headers: req.headers,
      },
      (answer) => {
        let bytes = 0
        answer.on('data', (c: Buffer) => (bytes += c.length))
        answer.on('end', () =>
          this.emit(
            {
              method: (req.method ?? 'GET').toUpperCase(),
              host: target.host,
              path: url.pathname,
              ...(url.search && { query: url.search }),
              traffic: 'passthrough',
              status: answer.statusCode,
              matched: true,
              durationMs: Date.now() - startedAt,
              bytes,
            },
            req.socket
          )
        )
        res.writeHead(answer.statusCode ?? 502, answer.headers)
        answer.pipe(res)
      }
    )
    upstream.on('error', () => res.destroy())
    req.pipe(upstream)
  }

  private notifyWaiters(request: RecordedRequest): void {
    const waiter = this.waiters.find((w) => matchesWaiter(w, request))
    if (!waiter) return
    this.waiters = this.waiters.filter((w) => w !== waiter)
    this.consumed.add(request)
    waiter.resolve(request)
  }
}

/** `host:port` (a CONNECT target), with `defaultPort` when it names none. */
function splitHostPort(target: string, defaultPort: number): { hostname: string; port: number } {
  const m = /^\[?([^\]]+?)\]?(?::(\d+))?$/.exec(target)
  return { hostname: (m?.[1] ?? target).toLowerCase(), port: m?.[2] ? Number(m[2]) : defaultPort }
}

function flatHeaders(headers: http.IncomingHttpHeaders | http.OutgoingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers))
    if (v !== undefined) out[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v)
  return out
}

/** Headers for the trace, with credentials masked. */
export function maskHeaders(headers: Record<string, string>): Record<string, string> {
  const out = flatHeaders(headers)
  for (const k of Object.keys(out)) if (SECRET_HEADERS.has(k)) out[k] = MASKED
  return out
}

/** A real server's body as text, decompressed for the trace. */
function decodeBody(raw: Buffer, headers: Record<string, string>): string {
  try {
    const encoding = headers['content-encoding']
    if (encoding === 'gzip') return zlib.gunzipSync(raw).toString('utf8')
    if (encoding === 'deflate') return zlib.inflateSync(raw).toString('utf8')
    if (encoding === 'br') return zlib.brotliDecompressSync(raw).toString('utf8')
  } catch {}
  return raw.toString('utf8')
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
