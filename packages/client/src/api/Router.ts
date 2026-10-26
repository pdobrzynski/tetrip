/** What the mock server answers. Everything is optional: `{}` is an empty 200. */
export interface MockResponse {
  /** @default 200 */
  status?: number
  /** Sent as `application/json`. */
  json?: unknown
  /** Raw body - use `json` for JSON. */
  body?: string | Buffer
  /** A file to send as the body, relative to the working directory (`.json` files are sent as JSON). */
  file?: string
  headers?: Record<string, string>
  /** Wait this long before answering. */
  delayMs?: number
  /**
   * Simulate a network failure instead of answering:
   * - `'disconnect'` - close the connection (the app sees an I/O error)
   * - `'hang'`       - never answer (the app hits its own timeout)
   */
  fail?: 'disconnect' | 'hang'
}

/** A request the app sent to the mock server. */
export interface RecordedRequest {
  method: string
  /**
   * Host the app addressed, e.g. `api.example.com` - with proxy mode the real
   * backend's host; with the launch extra the mock server's (`localhost:8765`).
   */
  host: string
  /** `https` for a request the proxy decrypted. */
  scheme: 'http' | 'https'
  /** Path without the query string, e.g. `/items`. */
  path: string
  query: Record<string, string>
  /** Values of `:name` segments in the matched route, e.g. `{ id: '3' }` for `GET /items/:id`. */
  params: Record<string, string>
  /** Header names are lower-case. */
  headers: Record<string, string>
  body: string
  /** The body parsed as JSON (cast it to your type: `req.json() as Login`). Throws if it is not JSON. */
  json(): unknown
  /**
   * Status the mock server answered with (501 when no route matched, undefined
   * for `fail`). Set once the answer is sent - right after `waitForRequest()`
   * it may still be undefined; use `waitForResponse()` for the status.
   */
  status?: number
  /** False when no route matched - the test fails at the end. */
  matched: boolean
  /** When the request arrived (ms since epoch). */
  at: number
  /**
   * Resolves once the mock server has sent its answer - e.g. to wait until the
   * app has the data. Null when no answer was sent: a route's `fail`, or an
   * inspected host's real server could not be reached.
   *
   * @example
   * const req = await device.waitForRequest('GET /items')
   * await expect(device.getByText('Loading')).toBeVisible()
   * await req.response
   */
  response: Promise<RecordedResponse | null>
}

/** What the mock server - or, for an inspected host, the real server - answered a request with. */
export interface RecordedResponse {
  status: number
  body: string
  /** The body parsed as JSON. Throws if it is not JSON. */
  json(): unknown
  request: RecordedRequest
}

export type RouteHandler = MockResponse | ((request: RecordedRequest) => MockResponse | Promise<MockResponse>)

export interface WaitForRequestOptions {
  /** Milliseconds; defaults to `MOBLIGHT_ACTION_TIMEOUT` (5000). */
  timeout?: number
  /** Only requests this returns true for, e.g. `(req) => req.query.q === 'dune'`. */
  match?: (request: RecordedRequest) => boolean
}

export interface RouteOptions {
  /** Answer only this many requests, then fall through to the next matching route (MockWebServer's `enqueue`). */
  times?: number
  /**
   * Answer only requests this returns true for - e.g. by body:
   * `match: (req) => (req.json() as Sync).full === true`. Others fall through to the next matching route.
   */
  match?: (request: RecordedRequest) => boolean
}

/**
 * A parsed `'METHOD host/path?query'` pattern: method `*` matches any method;
 * the host is optional (any host when left out) and may start with `*.` for
 * subdomains; `:name` matches one segment; a trailing `*` the rest. Each query
 * parameter in the pattern must be in the request with that value (`*` - any
 * value); others are ignored.
 */
export interface RoutePattern {
  method: string
  /** Lower-case; `:port` included only when the pattern names one. */
  host?: string
  segments: string[]
  query: Record<string, string>
  source: string
}

export function parsePattern(spec: string): RoutePattern {
  const trimmed = spec.trim()
  const m = /^([A-Za-z]+)\s+(\S+)$/.exec(trimmed)
  const method = m ? m[1]!.toUpperCase() : '*'
  const target = m ? m[2]! : trimmed
  const slash = target.indexOf('/')
  const host = slash > 0 ? target.slice(0, slash).toLowerCase() : undefined
  const path = slash > 0 ? target.slice(slash) : target
  if ((!path.startsWith('/') && path !== '*') || (host !== undefined && !/^(\*\.)?[a-z0-9.-]+(:\d+)?$/.test(host))) {
    throw new Error(
      `Invalid route '${spec}': expected 'METHOD /path' or 'METHOD host/path', e.g. 'POST /login' or 'GET api.example.com/items'`
    )
  }
  const queryAt = path.indexOf('?')
  const query = queryAt === -1 ? {} : Object.fromEntries(new URLSearchParams(path.slice(queryAt + 1)))
  return { method, ...(host !== undefined && { host }), segments: splitPath(path), query, source: trimmed }
}

/** Whether a request to `host` (`name` or `name:port`) is one `pattern` (a RoutePattern host) names. */
export function hostMatches(pattern: string, host: string): boolean {
  const requested = host.toLowerCase()
  const candidate = pattern.includes(':') ? requested : requested.replace(/:\d+$/, '')
  if (pattern.startsWith('*.')) return candidate.endsWith(pattern.slice(1))
  return candidate === pattern
}

function splitPath(path: string): string[] {
  return path.split('?')[0]!.split('/').filter(Boolean)
}

/** Matches a request against a pattern; returns the `:name` params, or null when it does not match. */
export function matchPattern(
  pattern: RoutePattern,
  method: string,
  path: string,
  query: Record<string, string> = {},
  host?: string
): Record<string, string> | null {
  if (pattern.method !== '*' && pattern.method !== method.toUpperCase()) return null
  if (pattern.host !== undefined && (host === undefined || !hostMatches(pattern.host, host))) return null
  for (const [key, value] of Object.entries(pattern.query)) {
    if (query[key] === undefined || (value !== '*' && query[key] !== value)) return null
  }
  const parts = splitPath(path)
  const params: Record<string, string> = {}
  for (let i = 0; i < pattern.segments.length; i++) {
    const seg = pattern.segments[i]!
    if (seg === '*' && i === pattern.segments.length - 1) return params
    const part = parts[i]
    if (part === undefined) return null
    if (seg.startsWith(':')) params[seg.slice(1)] = decodeURIComponent(part)
    else if (seg !== part) return null
  }
  return parts.length === pattern.segments.length ? params : null
}

interface Route {
  pattern: RoutePattern
  handler: RouteHandler
  match?: (request: RecordedRequest) => boolean
  remaining: number
}

/** Routes in registration order; the most recently added matching route wins. */
export class Router {
  private routes: Route[] = []

  add(spec: string, handler: RouteHandler, { times, match }: RouteOptions = {}): void {
    if (times !== undefined && (!Number.isInteger(times) || times < 1)) {
      throw new Error(`route('${spec}'): times must be a positive integer`)
    }
    this.routes.push({ pattern: parsePattern(spec), handler, match, remaining: times ?? Infinity })
  }

  /** Finds the route for a request and uses up one of its `times`. */
  take(request: RecordedRequest): { handler: RouteHandler; params: Record<string, string> } | null {
    for (let i = this.routes.length - 1; i >= 0; i--) {
      const route = this.routes[i]!
      const params = matchPattern(route.pattern, request.method, request.path, request.query, request.host)
      if (!params) continue
      if (route.match && !route.match({ ...request, params })) continue
      route.remaining--
      if (route.remaining <= 0) this.routes.splice(i, 1)
      return { handler: route.handler, params }
    }
    return null
  }

  /** The hosts the routes name - with proxy mode, requests to these are decrypted and answered here. */
  hosts(): string[] {
    return [...new Set(this.routes.flatMap((r) => (r.pattern.host ? [r.pattern.host] : [])))]
  }

  clear(): void {
    this.routes = []
  }
}
