import type { RecordedRequest } from './Router.js'

export interface ApiConfig {
  /** Port the app connects to on the device (`http://localhost:<port>`), forwarded to the mock server. */
  devicePort: number
  /** Name of the launch extra that carries the base URL. */
  extra: string
}

export const DEFAULT_API_DEVICE_PORT = 8765
export const DEFAULT_API_EXTRA = 'baseUrl'

/** `api` settings from moblight.config, passed to the test workers by `moblight run`. */
export function apiConfigFromEnv(): ApiConfig {
  const port = parseInt(process.env.MOBLIGHT_API_PORT ?? '', 10)
  return {
    devicePort: Number.isInteger(port) && port > 0 ? port : DEFAULT_API_DEVICE_PORT,
    extra: process.env.MOBLIGHT_API_EXTRA || DEFAULT_API_EXTRA,
  }
}

/** `?a=1&b=2`, or an empty string. */
export function queryString(query: Record<string, string>): string {
  const q = new URLSearchParams(query).toString()
  return q ? `?${q}` : ''
}

/** The requests received in this test, for error messages. */
export function describeRequests(requests: RecordedRequest[]): string {
  if (requests.length === 0)
    return '  Received in this test: none - does the app use the base URL moblight passes at launch?'
  const lines = requests.map(
    (r) =>
      `    ${r.method.padEnd(6)} ${r.path}${queryString(r.query)}   ${r.status ?? '-'}${r.matched ? '' : ' (no matching route)'}`
  )
  return `  Received in this test:\n${lines.join('\n')}`
}
