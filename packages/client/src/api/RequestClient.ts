import { callerStack, userError } from '../utils/userError.js'
import { TRACE_BODY_LIMIT, maskHeaders, type NetworkEvent } from './MockServer.js'

const DEFAULT_REQUEST_TIMEOUT = 30_000

/** `api.request` in moblight.config: defaults for every request the test sends. */
export interface RequestConfig {
  /** Prepended to relative URLs: `request.get('/items')` -> `<baseUrl>/items`. */
  baseUrl?: string
  /** Sent with every request; a request's own headers override them. */
  headers?: Record<string, string>
  /** Milliseconds. @default 30000 */
  timeout?: number
}

/** A file in a `multipart` body. */
export interface FilePayload {
  name: string
  mimeType?: string
  buffer: Buffer | Uint8Array
}

export interface RequestOptions {
  headers?: Record<string, string>
  /** Added to the URL's query string. */
  query?: Record<string, string | number | boolean>
  /** Sent as JSON, with `content-type: application/json`. */
  json?: unknown
  /** Sent as `application/x-www-form-urlencoded`. */
  form?: Record<string, string | number | boolean>
  /** Sent as `multipart/form-data`; a field is a string or a file. */
  multipart?: Record<string, string | FilePayload>
  /** Sent as is. */
  body?: string | Buffer | Uint8Array
  /** Milliseconds; overrides `api.request.timeout`. */
  timeout?: number
  /** Throw when the status is not 2xx, with the response body in the message. @default false */
  failOnStatus?: boolean
}

/** What the test sent - `response.request`. */
export interface SentRequest {
  method: string
  url: string
  /** Header names are lower-case. */
  headers: Record<string, string>
  /** The body as text; multipart bodies are summarised. */
  body?: string
}

/** A response to a request the test sent. The body is read before it is returned. */
export class ApiResponse {
  /** @internal */
  constructor(
    readonly status: number,
    readonly statusText: string,
    /** The final URL, after redirects. */
    readonly url: string,
    /** Header names are lower-case. */
    readonly headers: Record<string, string>,
    readonly request: SentRequest,
    private readonly raw: Buffer
  ) {}

  /** True for 2xx. */
  get ok(): boolean {
    return this.status >= 200 && this.status < 300
  }

  body(): Buffer {
    return this.raw
  }

  text(): string {
    return this.raw.toString('utf8')
  }

  /** The body parsed as JSON (cast it to your type: `res.json() as Item[]`). Throws if it is not JSON. */
  json(): unknown {
    try {
      return JSON.parse(this.text()) as unknown
    } catch {
      throw new Error(`${this.request.method} ${this.url}: the response body is not JSON: ${bodyPreview(this.text())}`)
    }
  }
}

/**
 * Sends HTTP requests from the test - to set up data, check the backend after
 * the app acted, or test an API on its own. Every request appears in the trace
 * next to the app's.
 *
 * @example
 * const res = await request.post('/items', { json: { title: 'Dune' } })
 * expect(res).toBeOK()
 * const { id } = res.json() as { id: string }
 */
export class RequestClient {
  /** @internal */
  constructor(
    private readonly config: RequestConfig = {},
    private readonly onExchange: (event: NetworkEvent) => void = () => {}
  ) {}

  get(url: string, options?: RequestOptions): Promise<ApiResponse> {
    return this.send('GET', url, options, callerStack())
  }

  post(url: string, options?: RequestOptions): Promise<ApiResponse> {
    return this.send('POST', url, options, callerStack())
  }

  put(url: string, options?: RequestOptions): Promise<ApiResponse> {
    return this.send('PUT', url, options, callerStack())
  }

  patch(url: string, options?: RequestOptions): Promise<ApiResponse> {
    return this.send('PATCH', url, options, callerStack())
  }

  delete(url: string, options?: RequestOptions): Promise<ApiResponse> {
    return this.send('DELETE', url, options, callerStack())
  }

  head(url: string, options?: RequestOptions): Promise<ApiResponse> {
    return this.send('HEAD', url, options, callerStack())
  }

  /** Any method: `request.fetch('OPTIONS', '/items')`. */
  fetch(method: string, url: string, options?: RequestOptions): Promise<ApiResponse> {
    return this.send(method.toUpperCase(), url, options, callerStack())
  }

  /**
   * A client with other defaults - e.g. an authenticated one. Headers are
   * merged with this client's.
   *
   * @example
   * const authed = request.with({ headers: { authorization: `Bearer ${token}` } })
   */
  with(overrides: RequestConfig): RequestClient {
    return new RequestClient(
      {
        ...this.config,
        ...overrides,
        headers: { ...this.config.headers, ...overrides.headers },
      },
      this.onExchange
    )
  }

  private async send(method: string, path: string, options: RequestOptions = {}, stack: string): Promise<ApiResponse> {
    const url = this.resolve(path, options.query, stack)
    const { body, contentType, traceBody } = encodeBody(options)
    const headers = lowerKeys({
      ...(contentType && { 'content-type': contentType }),
      ...this.config.headers,
      ...options.headers,
    })
    const sent: SentRequest = { method, url: url.href, headers, ...(traceBody !== undefined && { body: traceBody }) }
    const timeout = options.timeout ?? this.config.timeout ?? DEFAULT_REQUEST_TIMEOUT
    const startedAt = Date.now()
    const base = {
      method,
      host: url.host,
      path: url.pathname,
      ...(url.search && { query: url.search }),
      at: startedAt,
      traffic: 'test' as const,
      matched: true,
      requestHeaders: maskHeaders(headers),
      ...(traceBody && { requestBody: traceBody.slice(0, TRACE_BODY_LIMIT) }),
    }

    let res: Response
    let raw: Buffer
    try {
      res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(timeout) })
      raw = Buffer.from(await res.arrayBuffer())
    } catch (err) {
      const reason = failureReason(err, timeout)
      this.onExchange({ ...base, durationMs: Date.now() - startedAt, failure: reason })
      throw userError(`${method} ${url.href}: ${reason}`, stack)
    }

    const responseHeaders = responseHeaderRecord(res.headers)
    this.onExchange({
      ...base,
      status: res.status,
      durationMs: Date.now() - startedAt,
      bytes: raw.length,
      responseHeaders: maskHeaders(responseHeaders),
      responseBody: traceText(raw, responseHeaders['content-type']).slice(0, TRACE_BODY_LIMIT),
    })
    const response = new ApiResponse(res.status, res.statusText, res.url || url.href, responseHeaders, sent, raw)
    if (options.failOnStatus && !response.ok) {
      throw userError(
        `${method} ${url.href}: ${response.status} ${response.statusText}\n${bodyPreview(response.text())}`,
        stack
      )
    }
    return response
  }

  private resolve(path: string, query: RequestOptions['query'], stack: string): URL {
    let url: URL
    if (/^https?:\/\//i.test(path)) {
      url = new URL(path)
    } else if (this.config.baseUrl) {
      url = new URL(`${this.config.baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`)
    } else {
      throw userError(
        `request: '${path}' is relative and no base URL is set - use a full URL, ` +
          `set api.request.baseUrl in moblight.config.ts, or request.with({ baseUrl })`,
        stack
      )
    }
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.append(k, String(v))
    return url
  }
}

function encodeBody(options: RequestOptions): {
  body?: string | Uint8Array<ArrayBuffer> | FormData
  contentType?: string
  traceBody?: string
} {
  if (options.json !== undefined) {
    const text = JSON.stringify(options.json)
    return { body: text, contentType: 'application/json', traceBody: text }
  }
  if (options.form) {
    const text = new URLSearchParams(stringValues(options.form)).toString()
    return { body: text, contentType: 'application/x-www-form-urlencoded', traceBody: text }
  }
  if (options.multipart) {
    // fetch sets the content type with its boundary.
    const form = new FormData()
    const summary: string[] = []
    for (const [field, value] of Object.entries(options.multipart)) {
      if (typeof value === 'string') {
        form.append(field, value)
        summary.push(`${field}=${value}`)
      } else {
        form.append(field, new Blob([new Uint8Array(value.buffer)], { type: value.mimeType ?? '' }), value.name)
        summary.push(`${field}=<file ${value.name}, ${value.buffer.length} B>`)
      }
    }
    return { body: form, traceBody: `[multipart] ${summary.join('&')}` }
  }
  if (options.body !== undefined) {
    const traceBody = typeof options.body === 'string' ? options.body : `[${options.body.length} B binary]`
    return { body: typeof options.body === 'string' ? options.body : new Uint8Array(options.body), traceBody }
  }
  return {}
}

function stringValues(record: Record<string, string | number | boolean>): Record<string, string> {
  return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, String(v)]))
}

function lowerKeys(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]))
}

function responseHeaderRecord(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {}
  headers.forEach((value, key) => (out[key] = value))
  const cookies = headers.getSetCookie()
  if (cookies.length) out['set-cookie'] = cookies.join(', ')
  return out
}

function traceText(raw: Buffer, contentType: string | undefined): string {
  if (contentType && !/json|text|xml|javascript|x-www-form-urlencoded/i.test(contentType) && raw.length > 0) {
    return `[${raw.length} B ${contentType}]`
  }
  return raw.toString('utf8')
}

function failureReason(err: unknown, timeout: number): string {
  if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError'))
    return `timed out after ${timeout}ms`
  const cause = err instanceof Error ? (err.cause as { code?: string; message?: string } | undefined) : undefined
  if (cause?.message) return cause.message
  return err instanceof Error ? err.message : String(err)
}

export function bodyPreview(text: string): string {
  if (!text) return '(empty body)'
  return text.length > 500 ? `${text.slice(0, 500)}…` : text
}
