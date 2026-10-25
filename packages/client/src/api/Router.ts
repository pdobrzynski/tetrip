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
  /** Status the mock server answered with (501 when no route matched, undefined for `fail`). */
  status?: number
  /** False when no route matched - the test fails at the end. */
  matched: boolean
  /** When the request arrived (ms since epoch). */
  at: number
}

export type RouteHandler = MockResponse | ((request: RecordedRequest) => MockResponse | Promise<MockResponse>)

export interface RouteOptions {
  /** Answer only this many requests, then fall through to the next matching route (MockWebServer's `enqueue`). */
  times?: number
}

/** A parsed `'METHOD /path'` pattern: method `*` matches any method; `:name` one segment; a trailing `*` the rest. */
export interface RoutePattern {
  method: string
  segments: string[]
  source: string
}

export function parsePattern(spec: string): RoutePattern {
  const trimmed = spec.trim()
  const m = /^([A-Za-z]+)\s+(\S+)$/.exec(trimmed)
  const method = m ? m[1]!.toUpperCase() : '*'
  const path = m ? m[2]! : trimmed
  if (!path.startsWith('/') && path !== '*') {
    throw new Error(`Invalid route '${spec}': expected 'METHOD /path' or '/path', e.g. 'POST /login'`)
  }
  return { method, segments: splitPath(path), source: trimmed }
}

function splitPath(path: string): string[] {
  return path.split('?')[0]!.split('/').filter(Boolean)
}

/** Matches `method path` against a pattern; returns the `:name` params, or null when it does not match. */
export function matchPattern(pattern: RoutePattern, method: string, path: string): Record<string, string> | null {
  if (pattern.method !== '*' && pattern.method !== method.toUpperCase()) return null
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
  remaining: number
}

/** Routes in registration order; the most recently added matching route wins. */
export class Router {
  private routes: Route[] = []

  add(spec: string, handler: RouteHandler, { times }: RouteOptions = {}): void {
    if (times !== undefined && (!Number.isInteger(times) || times < 1)) {
      throw new Error(`route('${spec}'): times must be a positive integer`)
    }
    this.routes.push({ pattern: parsePattern(spec), handler, remaining: times ?? Infinity })
  }

  /** Finds the route for a request and uses up one of its `times`. */
  take(method: string, path: string): { handler: RouteHandler; params: Record<string, string> } | null {
    for (let i = this.routes.length - 1; i >= 0; i--) {
      const route = this.routes[i]!
      const params = matchPattern(route.pattern, method, path)
      if (!params) continue
      route.remaining--
      if (route.remaining <= 0) this.routes.splice(i, 1)
      return { handler: route.handler, params }
    }
    return null
  }

  clear(): void {
    this.routes = []
  }
}
