import { MockServer, MockConditions, NetworkEvent } from '../api/MockServer.js'
import type {
  RecordedRequest,
  RecordedResponse,
  RouteHandler,
  RouteOptions,
  WaitForRequestOptions,
} from '../api/Router.js'
import { apiConfigFromEnv, describeRequests, queryString, requestTarget } from '../api/config.js'
import { CertificateAuthority } from '../api/CertificateAuthority.js'
import { pointProxyAt } from '../api/deviceProxy.js'
import { ConnectionOwners } from '../api/ConnectionOwners.js'
import type { ExtraValue } from '../platform/launch.js'
import { userError } from '../utils/userError.js'
import { DEFAULT_TIMEOUT, DeviceContext } from './context.js'

type ProxySettings = { hosts: string[]; inspect: string[] }

/** The mock server the app's API calls go to, and proxy mode. */
export class ApiMocking {
  /** Mock HTTP server for the app's API calls; started on first use. */
  private mock: MockServer | null = null
  /** While true (per test), cold launches pass the mock server's URL to the app. */
  private enabled = false
  /** Unmatched requests already reported by checkRequests() in this test. */
  private reportedUnmatched = 0
  /**
   * From the end of a test until the next one launches its app or starts its
   * body, requests to the mock server are dropped (see MockServer.quarantined).
   */
  private holdingRequests = false
  private readonly config = apiConfigFromEnv()
  /** Proxy mode settings the test file asked for (`makeTest({ api: { proxy } })`), for this test. */
  private testProxy: ProxySettings | null = null
  /** This machine's CA, loaded on first use of proxy mode. */
  private ca: Promise<CertificateAuthority> | null = null

  constructor(
    private readonly ctx: DeviceContext,
    /** True for a package this session launched. */
    private readonly isLaunchedApp: (packageName: string) => boolean,
    private readonly onExchange: (event: NetworkEvent) => void
  ) {}

  /** True once this test enabled the mock server. */
  get isEnabled(): boolean {
    return this.enabled
  }

  get baseUrl(): string {
    return `http://localhost:${this.config.devicePort}`
  }

  async route(spec: string, response: RouteHandler, options?: RouteOptions): Promise<void> {
    const mock = await this.enable()
    mock.route(spec, response, options)
  }

  waitForRequest(stack: string, spec: string, options: WaitForRequestOptions): Promise<RecordedRequest> {
    return this.awaitRequest(spec, options, stack, (request) => request)
  }

  waitForResponse(stack: string, spec: string, options: WaitForRequestOptions): Promise<RecordedResponse | null> {
    return this.awaitRequest(spec, options, stack, (request) => request.response)
  }

  private async awaitRequest<T>(
    spec: string,
    { timeout = DEFAULT_TIMEOUT, match }: WaitForRequestOptions,
    stack: string,
    then: (request: RecordedRequest) => T | Promise<T>
  ): Promise<T> {
    const mock = await this.enable()
    const { promise, cancel } = mock.waitForRequest(spec, match)
    let arrived: RecordedRequest | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        cancel()
        const message = arrived
          ? `Timed out after ${timeout}ms waiting for the response to ${arrived.method} ${requestTarget(arrived)}: ` +
            `the request arrived ${Date.now() - arrived.at}ms ago and has not been answered`
          : `Timed out after ${timeout}ms waiting for request ${spec}\n${this.describeRequests()}`
        reject(userError(message, stack))
      }, timeout)
    })
    try {
      return await Promise.race([
        promise.then((request) => {
          arrived = request
          return then(request)
        }),
        timedOut,
      ])
    } finally {
      clearTimeout(timer)
    }
  }

  requests(): RecordedRequest[] {
    return this.mock?.requests() ?? []
  }

  /** Starts the mock server (once per device) and makes the next cold launches pass its URL to the app. */
  async enable(proxy?: { hosts?: string[]; inspect?: string[] }): Promise<MockServer> {
    if (proxy) this.testProxy = { hosts: lower(proxy.hosts), inspect: lower(proxy.inspect) }
    if (!this.mock) {
      const mock = await MockServer.start()
      try {
        await this.ctx.tunnel.adb('reverse', `tcp:${this.config.devicePort}`, `tcp:${mock.port}`)
      } catch (err) {
        await mock.close()
        throw err
      }
      mock.onExchange = (event) => this.onExchange(this.markOtherApps(event))
      mock.quarantined = this.holdingRequests
      this.mock = mock
    }
    const settings = this.proxySettings
    this.mock.configureProxy(settings && { ...settings, ca: await this.certificateAuthority() })
    if (settings) {
      // Every app on the device uses the proxy: tell their requests apart.
      this.mock.identifyApps(
        new ConnectionOwners((script) => this.ctx.tunnel.shellScript(script), this.config.devicePort)
      )
      await pointProxyAt((...args) => this.ctx.tunnel.shell(...args), this.ctx.restore, this.config.devicePort)
    }
    this.enabled = true
    return this.mock
  }

  /** Simulated network conditions for the mock server's responses; ignored until it is started. */
  setConditions(conditions: Partial<MockConditions>): void {
    this.mock?.setConditions(conditions)
  }

  /** Lets requests through, or drops them until the test's app launches (see `Device[HOLD_REQUESTS]`). */
  hold(hold: boolean): void {
    this.holdingRequests = hold
    if (this.mock) this.mock.quarantined = hold
  }

  /** The caller's extras plus those moblight adds to every cold launch. */
  launchExtras(extras: Record<string, ExtraValue> = {}): Record<string, ExtraValue> {
    // Proxy mode reaches the app through the device's proxy, not a URL of its own.
    return this.enabled && !this.proxySettings ? { [this.config.extra]: this.baseUrl, ...extras } : { ...extras }
  }

  /** Throws when the app sent requests no route matched. */
  checkRequests(): void {
    const error = this.unmatchedRequestsError()
    if (!error) return
    this.reportedUnmatched = this.mock!.unmatched().length
    throw error
  }

  /** Clears the mock server after a test; returns a warning for requests no route matched since checkRequests(). */
  endTest(): string[] {
    const warnings: string[] = []
    if (this.mock) {
      const late = this.mock.unmatched().length > this.reportedUnmatched ? this.unmatchedRequestsError() : null
      if (late) warnings.push(late.message)
      this.mock.reset()
    }
    this.hold(true)
    this.reportedUnmatched = 0
    this.enabled = false
    this.testProxy = null
    return warnings
  }

  async close(): Promise<void> {
    if (!this.mock) return
    await this.mock.close()
    await this.ctx.tunnel.adb('reverse', '--remove', `tcp:${this.config.devicePort}`).catch(() => {})
  }

  private unmatchedRequestsError(): Error | null {
    const unmatched = this.mock?.unmatched() ?? []
    if (unmatched.length === 0) return null
    const error = new Error(
      `${unmatched.length} request${unmatched.length > 1 ? 's' : ''} had no matching route:\n` +
        unmatched.map((r) => `  ${r.method} ${requestTarget(r)}${queryString(r.query)}`).join('\n') +
        `\n${this.describeRequests()}\n` +
        `Add a route, e.g.:  await device.route('${unmatched[0]!.method} ${requestTarget(unmatched[0]!)}', { json: {} })`
    )
    error.name = 'MockServerError'
    error.stack = `${error.name}: ${error.message}`
    return error
  }

  /** Flags a request another app sent - not one this session launched - so traces can set it apart. */
  private markOtherApps(event: NetworkEvent): NetworkEvent {
    if (!event.app || event.app.split(',').some((p) => this.isLaunchedApp(p))) return event
    return { ...event, otherApp: true }
  }

  /** Proxy mode's hosts for this test - the test file's, else moblight.config's - or null without proxy mode. */
  private get proxySettings(): ProxySettings | null {
    return this.testProxy ?? this.config.proxy
  }

  private certificateAuthority(): Promise<CertificateAuthority> {
    this.ca ??= CertificateAuthority.load()
    return this.ca
  }

  /** The requests received in this test, for error messages. */
  private describeRequests(): string {
    return describeRequests(this.mock?.requests() ?? [], {
      proxy: this.mock?.proxyMode ?? false,
      untrusted: this.mock?.untrustedHosts() ?? [],
    })
  }
}

/** Host names compare case-insensitively. */
function lower(hosts: string[] = []): string[] {
  return hosts.map((h) => h.toLowerCase())
}
