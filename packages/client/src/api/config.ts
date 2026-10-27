import type { RecordedRequest } from './Router.js'
import type { RequestConfig } from './RequestClient.js'

export interface ApiConfig {
  /** Port the app connects to on the device (`http://localhost:<port>`), forwarded to the mock server. */
  devicePort: number
  /** Name of the launch extra that carries the base URL. */
  extra: string
  /** Proxy mode (`api.proxy` in moblight.config): the device's HTTP proxy points at the mock server. */
  proxy: { hosts: string[]; inspect: string[] } | null
}

export const DEFAULT_API_DEVICE_PORT = 8765
export const DEFAULT_API_EXTRA = 'baseUrl'

/** `api` settings from moblight.config, passed to the test workers by `moblight run`. */
export function apiConfigFromEnv(): ApiConfig {
  const port = parseInt(process.env.MOBLIGHT_API_PORT ?? '', 10)
  return {
    devicePort: Number.isInteger(port) && port > 0 ? port : DEFAULT_API_DEVICE_PORT,
    extra: process.env.MOBLIGHT_API_EXTRA || DEFAULT_API_EXTRA,
    proxy: proxyFromEnv(process.env.MOBLIGHT_API_PROXY),
  }
}

/** `api.request` from moblight.config, passed to the test workers by `moblight run`. */
export function requestConfigFromEnv(): RequestConfig {
  const value = process.env.MOBLIGHT_API_REQUEST
  return value ? (JSON.parse(value) as RequestConfig) : {}
}

function proxyFromEnv(value: string | undefined): ApiConfig['proxy'] {
  if (!value) return null
  const { hosts = [], inspect = [] } = JSON.parse(value) as { hosts?: string[]; inspect?: string[] }
  return { hosts: hosts.map((h) => h.toLowerCase()), inspect: inspect.map((h) => h.toLowerCase()) }
}

/** `?a=1&b=2`, or an empty string. */
export function queryString(query: Record<string, string>): string {
  const q = new URLSearchParams(query).toString()
  return q ? `?${q}` : ''
}

/** `api.example.com/items` - or just `/items` for a request to the mock server itself (the launch extra). */
export function requestTarget(r: Pick<RecordedRequest, 'host' | 'path'>): string {
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(r.host) ? r.path : `${r.host}${r.path}`
}

/**
 * The requests received in this test, for error messages. `untrusted`: hosts
 * the app refused moblight's certificate for (proxy mode).
 */
export function describeRequests(
  requests: RecordedRequest[],
  { proxy = false, untrusted = [] }: { proxy?: boolean; untrusted?: string[] } = {}
): string {
  const rejected = untrusted.length
    ? `\n  The app rejected moblight's certificate for ${untrusted.join(', ')} - its debug build must trust the CA:` +
      `\n  run \`moblight ca\` for the file and the network_security_config entry.`
    : ''
  if (requests.length === 0) {
    const hint = proxy
      ? "does the app use the device's HTTP proxy, and are its hosts in api.proxy.hosts or in a route?"
      : 'does the app use the base URL moblight passes at launch?'
    return `  Received in this test: none - ${hint}${rejected}`
  }
  const lines = requests.map(
    (r) =>
      `    ${r.method.padEnd(6)} ${requestTarget(r)}${queryString(r.query)}   ${r.status ?? '-'}${r.matched ? '' : ' (no matching route)'}`
  )
  return `  Received in this test:\n${lines.join('\n')}${rejected}`
}
