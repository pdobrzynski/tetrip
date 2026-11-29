import { AdbTunnel } from './transport/AdbTunnel.js'
import { execAdb } from './transport/adb.js'
import { GrpcClient } from './transport/GrpcClient.js'
import { handshake } from './transport/handshake.js'
import { tokenFor, serialForwardedTo } from './transport/token.js'
import { DaemonGoneError, EventStream, describeStreamFailure } from './session/EventStream.js'
import type { PermissionDialog, AndroidPermission } from './session/PermissionDialog.js'
import type { AccessibilityTree } from './state/StateDetector.js'
import { TreeCache } from './state/TreeCache.js'
import { Waiter } from './state/Waiter.js'
import { Locator, LocatorQuery, BoundsQuery, ActionEvent, callerStack } from './Locator.js'
import { userError } from './utils/userError.js'
import { BatchBuilder } from './BatchBuilder.js'
import { Diagnostics } from './diag/Diagnostics.js'
import { DiagnosticsStreamConsumer } from './diag/DiagnosticsStream.js'
import {
  CAPTURE_SCREEN,
  CAPTURE_VIEW,
  CHECK_REQUESTS,
  ENABLE_API,
  END_TEST,
  HOLD_REQUESTS,
  RECORD_ACTION,
  RECORD_REQUEST,
  TAKE_LISTENER_ERROR,
} from './internal.js'
import type { MockServer, NetworkEvent } from './api/MockServer.js'
import type {
  RecordedRequest,
  RecordedResponse,
  RouteHandler,
  RouteOptions,
  WaitForRequestOptions,
} from './api/Router.js'
import { DeviceInfo, detectDeviceInfo } from './platform/DeviceInfo.js'
import type { Feature } from './platform/Capabilities.js'
import type { KeyboardSetting } from './config.js'
import { RestoreRegistry, replayRestoreFile } from './platform/Restore.js'
import type { ExtraValue } from './platform/launch.js'
import { parseListening } from './platform/system.js'
import type { Orientation } from './platform/system.js'
import type { Rect } from './generated/device.js'
import type { NotificationInfo } from './platform/notifications.js'
import type { AppInfo } from './platform/appInfo.js'
import type { PushMessage } from './push/Fcm.js'
import { DEFAULT_TIMEOUT, DeviceContext, supports } from './device/context.js'
import { DeviceEventMap, DeviceEvents } from './device/DeviceEvents.js'
import { ApiMocking } from './device/ApiMocking.js'
import { Apps, INSTALL_TIMEOUT_MS, LAUNCH_TIMEOUT_MS } from './device/Apps.js'
import { CONFIG_TIMEOUT_MS, Settings } from './device/Settings.js'
import { Telephony } from './device/Telephony.js'
import { NETWORK_TIMEOUT_MS, Network, NetworkShape } from './device/Network.js'
import { NotificationMatch, Notifications } from './device/Notifications.js'
import { PUSH_TIMEOUT_MS, Push } from './device/Push.js'
import { Permissions } from './device/Permissions.js'

export type { NavigationEvent, SystemEvent, DeviceEventType } from './device/DeviceEvents.js'

/** Named hardware keys accepted by `pressKey()`. */
export type KeyCode =
  | 'back'
  | 'home'
  | 'enter'
  | 'delete'
  | 'tab'
  | 'space'
  | 'escape'
  | 'menu'
  | 'volume_up'
  | 'volume_down'
  | 'power'
  | 'dpad_up'
  | 'dpad_down'
  | 'dpad_left'
  | 'dpad_right'
  | 'dpad_center'

/** How often waitForKeyboard() re-checks when no UI event arrives. */
const KEYBOARD_POLL_MS = 100

/** How long one reconnect attempt waits for the daemon's channel. */
const RECONNECT_READY_MS = 2_000

/** How long connect() waits for the daemon before checking it runs at all. */
const FIRST_READY_MS = 1_000

/** The keyboard setting of this run (`keyboard` in tetrip.config.ts, passed on by `tetrip run`). */
function configuredKeyboard(): KeyboardSetting {
  return process.env.TETRIP_KEYBOARD === 'shown' ? 'shown' : 'hidden'
}

/** The soft keyboard mode of a session: the configured one, and the one a test switched to. */
interface KeyboardModes {
  configured: KeyboardSetting
  current: KeyboardSetting
  /** The daemon can keep the keyboard hidden (an older one cannot). */
  supported: boolean
}

/** connect() found no daemon to talk to: none is running, or it does not answer. */
export class DaemonUnreachableError extends Error {}

/**
 * Whether the daemon's server listens on the device; null when the device does
 * not say. Its package's process is no sign: Android starts it again on its own
 * after the daemon is killed.
 */
async function daemonListening(tunnel: AdbTunnel): Promise<boolean | null> {
  const tables = await tunnel.shellScript('cat /proc/net/tcp /proc/net/tcp6 2>/dev/null; true')
  return parseListening(tables, tunnel.remotePort)
}

/**
 * A session with one Android device. The features live in `device/` modules;
 * each public method here captures the caller's stack (for error messages that
 * point at the test) and hands off to its module.
 */
export class Device {
  private readonly treeCache: TreeCache
  private readonly waiter: Waiter
  private readonly deviceEvents: DeviceEvents
  private readonly api: ApiMocking
  private readonly apps: Apps
  private readonly settings: Settings
  private readonly telephony: Telephony
  private readonly network: Network
  private readonly notifications: Notifications
  private readonly push: Push
  private readonly permissions: Permissions

  /** @internal - diagnostics stream consumer; null when TETRIP_DIAG is off. */
  private diagnosticsStream: DiagnosticsStreamConsumer | null = null

  /** @internal - used by `expect(...)` to emit synthesized assertion events into the trace. */
  readonly [RECORD_ACTION] = (e: ActionEvent): void => {
    this.deviceEvents.emitAction(e)
  }

  /** @internal - used by the `request` fixture to put the test's own requests into the trace. */
  readonly [RECORD_REQUEST] = (e: NetworkEvent): void => {
    this.deviceEvents.emit('request', e)
  }

  private constructor(
    private readonly grpc: GrpcClient,
    private readonly events: EventStream,
    private readonly tunnel: AdbTunnel,
    /** What this device is: emulator or real device, API level, transport. Read once on connect. */
    readonly info: DeviceInfo,
    private readonly restore: RestoreRegistry,
    private readonly keyboard: KeyboardModes
  ) {
    const treeCache = new TreeCache(grpc)
    grpc.onTreeVersion = (version) => treeCache.requireVersion(version)
    const waiter = new Waiter(events, treeCache)
    // The daemon may have restarted (versions reset) or missed updates meanwhile.
    events.on('reconnected', () => treeCache.invalidate())
    const deviceEvents = new DeviceEvents(events, grpc, treeCache, waiter, (p) => this.apps.isAppUnderTest(p))
    const ctx: DeviceContext = {
      grpc,
      tunnel,
      treeCache,
      waiter,
      restore,
      info,
      emitSystem: (action, detail, startedAt) => deviceEvents.emitSystem(action, detail, startedAt),
    }
    this.treeCache = treeCache
    this.waiter = waiter
    this.deviceEvents = deviceEvents
    this.api = new ApiMocking(
      ctx,
      (p) => this.apps.isLaunched(p),
      (e) => deviceEvents.emit('request', e)
    )
    this.apps = new Apps(ctx, this.api)
    this.settings = new Settings(ctx)
    this.telephony = new Telephony(ctx)
    this.network = new Network(ctx, this.api)
    this.notifications = new Notifications(ctx, this.apps)
    this.push = new Push(ctx, this.api)
    this.permissions = new Permissions(ctx)
  }

  /**
   * Open a session against a daemon already running on the device. Both
   * options are optional:
   *
   * @param serial   ADB serial. Omit to use the first detected device.
   * @param timeout  How long to wait for the daemon's gRPC server to accept
   *                 connections, in ms. Default 15000.
   * @param port     Local TCP port the gRPC client connects to. Must match
   *                 the ADB forward set up by `tetrip connect`. Default 7777.
   * @param keyboard Whether the soft keyboard may show. Default: `keyboard` in
   *                 tetrip.config.ts, else `'hidden'`.
   */
  static async connect(
    serial?: string,
    {
      timeout = 15_000,
      port = 7777,
      keyboard = configuredKeyboard(),
    }: { timeout?: number; port?: number; keyboard?: KeyboardSetting } = {}
  ): Promise<Device> {
    const resolvedSerial = serial ?? (await serialForwardedTo(port)) ?? (await execAdb(['get-serialno'])).stdout.trim()
    const tunnel = await AdbTunnel.open(resolvedSerial, port)
    const grpc = new GrpcClient(`localhost:${port}`, await tokenFor(port, resolvedSerial))
    const unreachable = (why: string) =>
      new DaemonUnreachableError(
        `Could not connect to the tetrip daemon on localhost:${port}: ${why}.\nMake sure you ran: tetrip connect`
      )
    try {
      await grpc.waitReady(Math.min(timeout, FIRST_READY_MS))
    } catch {
      // A daemon that is not running will not come up by waiting for it.
      if ((await daemonListening(tunnel)) === false) throw unreachable(`no daemon is running on ${resolvedSerial}`)
      try {
        await grpc.waitReady(Math.max(1, timeout - FIRST_READY_MS))
      } catch {
        throw unreachable(`it did not answer within ${timeout}ms`)
      }
    }
    let daemon
    try {
      daemon = await handshake(grpc)
    } catch (err) {
      grpc.close()
      throw err
    }
    const keyboardModes: KeyboardModes = {
      configured: keyboard,
      current: keyboard,
      supported: daemon.capabilities.includes('keep_keyboard_hidden'),
    }
    // Recovery after a dropped stream: an adb server restart removes the port
    // forward, so re-create it, then make sure the daemon still answers.
    const events = new EventStream(
      grpc,
      async () => {
        await AdbTunnel.open(resolvedSerial, port)
        // The device answers but runs no daemon: nothing left to reconnect to.
        if ((await daemonListening(tunnel)) === false) throw new DaemonGoneError()
        await grpc.waitReady(RECONNECT_READY_MS)
        await handshake(grpc)
      },
      () => keyboardModes.current === 'hidden'
    )
    const info = await detectDeviceInfo(resolvedSerial, (script) => tunnel.shellScript(script))
    const leftovers = await replayRestoreFile(resolvedSerial)
    if (leftovers.length) {
      process.stderr.write(
        `[tetrip] ${resolvedSerial}: undid changes left by an earlier run: ${leftovers.join(', ')}\n`
      )
    }
    const device = new Device(grpc, events, tunnel, info, new RestoreRegistry(resolvedSerial), keyboardModes)
    await device.permissions.dialogsInEnglish()
    events.start()

    if (Diagnostics.enabled) {
      device.diagnosticsStream = new DiagnosticsStreamConsumer(grpc)
      device.diagnosticsStream.start()
    }

    return device
  }

  /** True once the daemon's event stream closes unexpectedly (process crashed or was killed). */
  get crashed(): boolean {
    return this.events.crashed
  }

  /** Why the daemon's event stream stopped, as a user-facing message, or null while it is healthy. */
  get streamFailure(): string | null {
    const failure = this.events.failure
    return failure ? describeStreamFailure(failure) : null
  }

  /**
   * True on the Android Emulator with its console reachable from this machine -
   * where emulator-only calls (`simulateIncomingCall()`, …) work.
   *
   * @example
   * test('an incoming call pauses the timer', async ({ device, skip }) => {
   *   if (!device.isEmulator) skip('needs the Android Emulator')
   *   ...
   * })
   */
  get isEmulator(): boolean {
    return this.info.kind === 'emulator'
  }

  /**
   * True when `feature` works on this device and machine. Use it to skip tests
   * that cannot run here; calling an unsupported feature throws an
   * `UnsupportedError` explaining why.
   *
   * @example
   * if (!device.supports('push.fcm')) skip('FCM is not set up')
   */
  supports(feature: Feature): boolean {
    return supports(this.info, feature)
  }

  /**
   * @internal - called by the fixtures at the end of each test body: throws
   * when the app sent requests no route matched, so the test fails.
   */
  [CHECK_REQUESTS](): void {
    this.api.checkRequests()
  }

  /**
   * @internal - the first error a `device.on()` listener threw or rejected with
   * since the last call, cleared by reading it. The fixtures fail the test with it.
   */
  [TAKE_LISTENER_ERROR](): Error | undefined {
    return this.deviceEvents.takeListenerError()
  }

  /**
   * @internal - called by the fixtures after every test: undoes the device-wide
   * changes the test made and clears the mock server. Returns problems to
   * report as warnings - it never throws, so the other fixtures still clean up.
   */
  async [END_TEST](): Promise<string[]> {
    const failed = await this.restore.runAll()
    const warnings = failed.map((f) => `could not undo ${f.key}: ${f.error}`)
    const { configured, current } = this.keyboard
    if (current !== configured) {
      await this.grpc
        .setKeyboard({ keep_hidden: configured === 'hidden' })
        .then(() => (this.keyboard.current = configured))
        .catch((err: Error) => warnings.push(`could not set the keyboard back to '${configured}': ${err.message}`))
    }
    return [...warnings, ...this.api.endTest()]
  }

  /**
   * @internal - the fixtures hold requests while a test sets up (the previous
   * test's app may still be running) and let them through when its body starts.
   * Launching an app lets them through too: from then on they are the test's.
   */
  [HOLD_REQUESTS](hold: boolean): void {
    this.api.hold(hold)
  }

  async waitFor(predicate: (tree: AccessibilityTree) => boolean, timeout = DEFAULT_TIMEOUT): Promise<void> {
    const stack = callerStack()
    return this.waiter.waitUntil(predicate, timeout, undefined, stack)
  }

  /** Low-level locator - compose any combination of query fields. */
  locator(query: LocatorQuery): Locator {
    return new Locator(query, this.waiter, this.treeCache, this.grpc, undefined, this.deviceEvents.emitAction)
  }

  /** Find by Compose testTag / Android resource ID (suffix match). */
  getById(resourceId: string): Locator {
    return this.locator({ resourceId })
  }

  /**
   * Find by visible text: a label, or the hint shown in an input field.
   *
   * @example
   * await device.getByText('Search emails').tap()
   */
  getByText(text: string): Locator {
    return this.locator({ text })
  }

  /** Find by accessibility contentDescription. */
  getByContentDesc(contentDesc: string): Locator {
    return this.locator({ contentDesc })
  }

  /**
   * Find by screen bounds. Supports an optional tolerance in pixels.
   *
   * @example
   * device.getByBounds({ left: 32, top: 540, right: 443, bottom: 596 })
   */
  getByBounds(bounds: BoundsQuery): Locator {
    return this.locator({ bounds })
  }

  /**
   * Returns a BatchBuilder for queuing multiple actions into a single round-trip.
   *
   * @example
   * await device.batch()
   *   .tap(device.getById('input_email'))
   *   .typeText('user@example.com')
   *   .tap(device.getById('btn_login'))
   *   .run()
   */
  batch(): BatchBuilder {
    return new BatchBuilder(this.treeCache, this.waiter, this.grpc, this.deviceEvents.emitAction)
  }

  // ── App lifecycle and interruptions ────────────────────────────────────────

  /**
   * Sends the app to the background, like pressing Home. Resolves once no
   * launched app is on screen.
   *
   * @example
   * await device.background()
   * await device.foreground('com.tetrip.testapp')
   */
  async background({ timeout = DEFAULT_TIMEOUT }: { timeout?: number } = {}): Promise<void> {
    return this.apps.background(callerStack(), timeout)
  }

  /**
   * Brings the app's existing task back to the front, like tapping its launcher
   * icon - the app resumes where it was, it does not cold-start.
   */
  async foreground(packageId: string, { timeout = LAUNCH_TIMEOUT_MS }: { timeout?: number } = {}): Promise<void> {
    return this.apps.foreground(callerStack(), packageId, timeout)
  }

  /**
   * Simulates Android killing the app while it is in the background (low
   * memory), then returns to it. The app must restore its state - screen,
   * inputs, scroll position - from what it saved. Unlike `stopApp()` (a
   * force-stop, which also removes the task), the task and its saved state are kept.
   *
   * @example
   * await device.getById('input_saved').type('draft')
   * await device.simulateProcessDeath('com.tetrip.testapp')
   * await expect(device.getById('input_saved')).toHaveText('draft')
   */
  async simulateProcessDeath(
    packageId: string,
    { timeout = LAUNCH_TIMEOUT_MS }: { timeout?: number } = {}
  ): Promise<void> {
    return this.apps.simulateProcessDeath(callerStack(), packageId, timeout)
  }

  /**
   * Rotates the screen and turns auto-rotate off. Restored after the test.
   * Rejects if the display does not rotate - e.g. the app locks its orientation.
   *
   * @example
   * await device.rotate('landscape')
   */
  async rotate(orientation: Orientation, { timeout = DEFAULT_TIMEOUT }: { timeout?: number } = {}): Promise<void> {
    return this.settings.rotate(callerStack(), orientation, timeout)
  }

  /**
   * Turns the screen off and locks the device. `unlock()` wakes it again (only
   * without a secure lock - PIN, pattern, password). Restored after the test.
   */
  async lock({ timeout = DEFAULT_TIMEOUT }: { timeout?: number } = {}): Promise<void> {
    return this.settings.lock(callerStack(), timeout)
  }

  /** Wakes the screen and dismisses the keyguard. Works only without a secure lock (PIN, pattern, password). */
  async unlock({ timeout = DEFAULT_TIMEOUT }: { timeout?: number } = {}): Promise<void> {
    return this.settings.unlock(callerStack(), timeout)
  }

  /**
   * Opens a deep link (`VIEW` intent). Pass the app's package to send it to
   * that app only and wait until the app is on screen.
   *
   * @example
   * await device.openDeepLink('tetrip://detail/3', 'com.tetrip.testapp')
   */
  async openDeepLink(
    url: string,
    packageId?: string,
    { timeout = LAUNCH_TIMEOUT_MS }: { timeout?: number } = {}
  ): Promise<void> {
    return this.apps.openDeepLink(callerStack(), url, packageId, timeout)
  }

  // ── Device settings (restored after each test) ─────────────────────────────

  /** Switches the system to dark (or light) mode. Restored after the test. */
  async setDarkMode(dark: boolean, { timeout = CONFIG_TIMEOUT_MS }: { timeout?: number } = {}): Promise<void> {
    return this.settings.setDarkMode(callerStack(), dark, timeout)
  }

  /** Sets the system font size (1.0 is the default; Android offers up to 2.0). Restored after the test. */
  async setFontScale(scale: number, { timeout = CONFIG_TIMEOUT_MS }: { timeout?: number } = {}): Promise<void> {
    return this.settings.setFontScale(callerStack(), scale, timeout)
  }

  // ── Emulator-only telephony ─────────────────────────────────────────────────

  /**
   * Rings the device with an incoming call from `number` (emulator only) and
   * resolves once it rings. On recent Android versions the call shows as a
   * heads-up while the app keeps running; `answerCall()` picks it up,
   * `endCall()` hangs up. Hung up after the test if still active.
   *
   * @example
   * test('a call pauses the timer', async ({ device, skip }) => {
   *   if (!device.isEmulator) skip('needs the Android Emulator')
   *   await device.simulateIncomingCall('5551234')
   *   await device.answerCall()
   *   await expect(device.getById('call_state')).toHaveText('in call')
   *   await device.endCall('5551234')
   * })
   */
  async simulateIncomingCall(number: string): Promise<void> {
    return this.telephony.simulateIncomingCall(callerStack(), number)
  }

  /** Answers the ringing call, like pressing the call button, and resolves once it is connected. */
  async answerCall(): Promise<void> {
    return this.telephony.answerCall(callerStack())
  }

  /** Ends the call from `number` - ringing or answered - as if the caller hung up (emulator only). */
  async endCall(number: string): Promise<void> {
    return this.telephony.endCall(callerStack(), number)
  }

  /** Delivers an SMS from `number` to the device (emulator only). */
  async simulateSms(number: string, text: string): Promise<void> {
    return this.telephony.simulateSms(callerStack(), number, text)
  }

  // ── Network conditions ─────────────────────────────────────────────────────

  /**
   * Turns Wi-Fi and mobile data off, and makes tetrip's mock server refuse
   * requests too (its traffic runs over adb, which stays up). Restored after
   * the test. Not available over adb Wi-Fi, which would cut the test session.
   *
   * @example
   * await device.goOffline()
   * await expect(device.getById('network_banner')).toBeVisible()
   * await device.goOnline()
   */
  async goOffline({ timeout = NETWORK_TIMEOUT_MS }: { timeout?: number } = {}): Promise<void> {
    return this.network.goOffline(callerStack(), timeout)
  }

  /** Turns Wi-Fi and mobile data back on and waits until the device has a network again. */
  async goOnline({ timeout = NETWORK_TIMEOUT_MS }: { timeout?: number } = {}): Promise<void> {
    return this.network.goOnline(callerStack(), timeout)
  }

  /**
   * Slows the network down to a mobile profile - `'gsm'`, `'edge'`, `'umts'`,
   * `'hsdpa'`, `'lte'` - or custom `{ downKbps, upKbps, latencyMs }`; `'full'`
   * removes the limits. Restored after the test.
   *
   * - Real traffic is shaped through the emulator console (emulator only).
   * - Mock server responses (`device.route()`) get the same latency and
   *   bandwidth on any device.
   *
   * @example
   * await device.setNetworkProfile('edge')
   */
  async setNetworkProfile(profile: NetworkShape): Promise<void> {
    return this.network.setNetworkProfile(callerStack(), profile)
  }

  // ── API mocking ────────────────────────────────────────────────────────────

  /**
   * Answers the app's HTTP requests matching `spec` - `'POST /login'`,
   * `'GET /items/:id'`, `'/health'` (any method), `'GET /files/*'`,
   * `'GET /items?page=2'` (these query parameters, others ignored). The most
   * recently added matching route wins; `times` limits how often it answers,
   * `match` which requests it takes (e.g. by body).
   *
   * The app must send its requests to the base URL tetrip passes as a launch
   * extra (`baseUrl` by default) - see "Make your app testable". Routes and
   * recorded requests are cleared after each test, and a request no route
   * matched fails the test.
   *
   * @example
   * await device.route('POST /login', { status: 401, json: { error: 'invalid_credentials' } })
   * await device.route('GET /items', (req) => ({ json: page(Number(req.query.page)) }))
   * await device.route('GET /items', { status: 500 }, { times: 1 })   // first call fails, then the route above answers
   * await device.route('POST /sync', { status: 409 }, { match: (req) => (req.json() as Sync).full })
   */
  async route(spec: string, response: RouteHandler, options?: RouteOptions): Promise<void> {
    return this.api.route(spec, response, options)
  }

  /**
   * Resolves with the first request matching `spec` (as in `route()`) and
   * `match` that an earlier call has not returned yet - already received, or
   * the next to arrive. Rejects after `timeout`, listing the requests that did
   * arrive. It resolves before the request is answered: use
   * `waitForResponse()` for the status and body the app got.
   *
   * @example
   * await device.getById('btn_login').tap()
   * const req = await device.waitForRequest('POST /login')
   * expect(req.json()).toEqual({ email: 'user@tetrip.test', password: 'wrong' })
   *
   * await device.waitForRequest('GET /search', { match: (req) => req.query.q === 'dune' })
   */
  async waitForRequest(spec: string, options: WaitForRequestOptions = {}): Promise<RecordedRequest> {
    return this.api.waitForRequest(callerStack(), spec, options)
  }

  /**
   * Like `waitForRequest()`, but resolves with the answer once the request has
   * been answered - by a route, or for an inspected host by the real server -
   * or null if no answer was sent (a route's `fail`, an unreachable server).
   * `timeout` covers both the request arriving and its answer.
   *
   * @example
   * await device.getById('btn_login').tap()
   * const res = await device.waitForResponse('POST /login')
   * expect(res?.status).toBe(401)
   * expect(res?.request.json()).toEqual({ email: 'user@tetrip.test', password: 'wrong' })
   */
  async waitForResponse(spec: string, options: WaitForRequestOptions = {}): Promise<RecordedResponse | null> {
    return this.api.waitForResponse(callerStack(), spec, options)
  }

  /** Every request the app sent to the mock server during this test, oldest first. */
  requests(): RecordedRequest[] {
    return this.api.requests()
  }

  /**
   * @internal - starts the mock server (once per device) and makes the next
   * cold launches pass its URL to the app. The fixtures call it for
   * `makeTest({ api: true })`; `route()` and `waitForRequest()` call it too.
   */
  async [ENABLE_API](proxy?: { hosts?: string[]; inspect?: string[] }): Promise<MockServer> {
    return this.api.enable(proxy)
  }

  /** The base URL the app reaches the mock server on, e.g. `http://localhost:8765`. */
  get apiBaseUrl(): string {
    return this.api.baseUrl
  }

  // ── Notifications ──────────────────────────────────────────────────────────

  /**
   * Sends a broadcast to `packageId` only (explicit, so manifest receivers get
   * it on Android 8+; delivered even when the app is stopped). Resolves with the
   * receiver's result code and data - code 0 and no data usually means no
   * receiver handled it.
   *
   * @example
   * // testapp's debug-only receiver posts one of the app's own notifications
   * await device.broadcast(APP, 'com.tetrip.testapp.debug.POST_NOTIFICATION', {
   *   title: 'Order shipped', deeplink: 'tetrip://detail/3',
   * })
   */
  async broadcast(
    packageId: string,
    action: string,
    extras: Record<string, ExtraValue> = {}
  ): Promise<{ code: number; data: string | null }> {
    return this.notifications.broadcast(callerStack(), packageId, action, extras)
  }

  /**
   * Pulls down the notification shade and resolves once it is on screen; its
   * notifications are then in the tree, so normal locators find them. Closed
   * after the test if still open.
   *
   * Heads-up notifications (shown over the app without opening the shade)
   * are not in the tree - assert them through the shade or `listNotifications()`.
   *
   * @example
   * await device.openNotifications()
   * await device.getByText('Order shipped').tap()
   */
  async openNotifications({ timeout = DEFAULT_TIMEOUT }: { timeout?: number } = {}): Promise<void> {
    return this.notifications.open(callerStack(), timeout)
  }

  /** Closes the notification shade and resolves once it is gone. */
  async closeNotifications({ timeout = DEFAULT_TIMEOUT }: { timeout?: number } = {}): Promise<void> {
    return this.notifications.close(callerStack(), timeout)
  }

  /**
   * The notifications currently posted - by `packageId`, or by every app.
   * Snoozed notifications and the summaries the system adds when it groups
   * notifications are left out.
   *
   * @example
   * const [n] = await device.listNotifications(APP)
   * expect(n).toMatchObject({ title: 'Order shipped', channel: 'orders', importance: 'high' })
   */
  async listNotifications(packageId?: string): Promise<NotificationInfo[]> {
    return this.notifications.list(packageId)
  }

  /**
   * Resolves once `packageId` has a notification matching `match` - a title
   * (exact), a pattern, or a predicate - and returns it. Rejects after
   * `timeout`, listing the app's notifications.
   *
   * @example
   * await device.getById('btn_post_order').tap()
   * await device.waitForNotification(APP, 'Order shipped')
   */
  async waitForNotification(
    packageId: string,
    match: NotificationMatch,
    { timeout = DEFAULT_TIMEOUT }: { timeout?: number } = {}
  ): Promise<NotificationInfo> {
    return this.notifications.waitFor(callerStack(), packageId, match, timeout)
  }

  /**
   * Removes `packageId`'s notifications. Android lets only the app itself
   * cancel them, so this **stops the app** (`am force-stop`), which makes the
   * system cancel them - call it before launching the app. Resolves once they are gone.
   */
  async clearNotifications(packageId: string, { timeout = DEFAULT_TIMEOUT }: { timeout?: number } = {}): Promise<void> {
    return this.notifications.clear(callerStack(), packageId, timeout)
  }

  // ── Push messages (FCM) ────────────────────────────────────────────────────

  /**
   * Sends a real push message through Firebase Cloud Messaging to the device
   * with `token`. Needs Google Play services on the device and a Firebase
   * service account key (`push.fcm.serviceAccount` in tetrip.config, or the
   * `TETRIP_FCM_SERVICE_ACCOUNT` environment variable); check with
   * `device.supports('push.fcm')`. Resolves when FCM accepted the message -
   * delivery takes from under a second to tens of seconds.
   *
   * @example
   * await device.sendPush({ token, title: 'Order shipped', data: { deeplink: 'tetrip://detail/3' } })  // notification message
   * await device.sendPush({ token, data: { title: 'Flash sale', text: '20% off' } })                  // data message
   */
  async sendPush(message: PushMessage): Promise<string> {
    return this.push.send(callerStack(), message)
  }

  /**
   * Resolves with the app's FCM registration token once the app reports it.
   *
   * - By default from the mock server: the app sends it to its backend like a
   *   real app would (`POST /push-token`; another request with `request`).
   *   Answer that request with a route, e.g.
   *   `device.route('POST /push-token', { status: 204 })`.
   * - `logcat: { packageId, tag }` reads it from the app's log instead (the
   *   app's current process only), for apps not using the mock server.
   *
   * @example
   * await device.route('POST /push-token', { status: 204 })
   * await device.getById('btn_enable_push').tap()
   * const token = await device.waitForFcmToken()
   */
  async waitForFcmToken({
    request = 'POST /push-token',
    logcat,
    timeout = PUSH_TIMEOUT_MS,
  }: { request?: string; logcat?: { packageId: string; tag: string }; timeout?: number } = {}): Promise<string> {
    return this.push.waitForToken(callerStack(), { request, logcat, timeout })
  }

  // ── Installing and updating the app ────────────────────────────────────────

  /**
   * Installs `apk` as a fresh app: uninstalls `packageId` first (with its
   * data), then installs. Pass the base APK and its splits as an array.
   * `grantPermissions` grants every runtime permission in the manifest.
   *
   * @example
   * await device.installApp(APP, 'apps/testapp/build/versions/testapp-v1.apk')
   */
  async installApp(
    packageId: string,
    apk: string | string[],
    { grantPermissions = false, timeout = INSTALL_TIMEOUT_MS }: { grantPermissions?: boolean; timeout?: number } = {}
  ): Promise<void> {
    return this.apps.installApp(callerStack(), packageId, apk, { grantPermissions, timeout })
  }

  /**
   * Installs `apk` over the installed app, keeping its data - what a store
   * update does. The new build must be signed with the same key.
   * `downgrade: true` allows a lower versionCode (debuggable builds only).
   *
   * @example
   * await device.updateApp(APP, 'apps/testapp/build/versions/testapp-v2.apk')
   * expect((await device.appInfo(APP))?.versionCode).toBe(2)
   */
  async updateApp(
    packageId: string,
    apk: string | string[],
    {
      downgrade = false,
      grantPermissions = false,
      timeout = INSTALL_TIMEOUT_MS,
    }: { downgrade?: boolean; grantPermissions?: boolean; timeout?: number } = {}
  ): Promise<void> {
    return this.apps.updateApp(callerStack(), packageId, apk, { downgrade, grantPermissions, timeout })
  }

  /** Uninstalls `packageId` with its data; does nothing when it is not installed. */
  async uninstallApp(packageId: string): Promise<void> {
    return this.apps.uninstallApp(packageId)
  }

  /**
   * The installed app's version and build flags, or null when it is not installed.
   *
   * @example
   * const info = await device.appInfo(APP)   // { versionCode: 2, versionName: '2.0', debuggable: true, installer: null, … }
   */
  async appInfo(packageId: string): Promise<AppInfo | null> {
    return this.apps.appInfo(packageId)
  }

  async goBack(): Promise<void> {
    const stack = callerStack()
    const res = await this.grpc.goBack()
    if (!res.success) throw userError('goBack(): the Back action was not delivered', stack)
    this.deviceEvents.emitAction({
      action: 'goBack',
      durationMs: res.finished_at && res.started_at ? res.finished_at - res.started_at : undefined,
    })
  }

  /**
   * Resets the app by clearing its data and relaunching it.
   *
   * - `clearData: false` restarts without wiping storage.
   * - `permissions` are granted after the data is cleared and before the app
   *   starts, so the first launch already has them (no dialog).
   * - `launch: false` leaves the app stopped, e.g. to prepare more state first.
   * - `extras` are passed to the launch intent (e.g. a base URL for a test build).
   * - Permissions that do not exist on the device's API level (e.g.
   *   `POST_NOTIFICATIONS` before Android 13) are skipped: what they guard is
   *   allowed there by default.
   *
   * @example
   * await device.resetApp('com.tetrip.testapp')
   * await device.resetApp('com.tetrip.testapp', { clearData: false })
   * await device.resetApp('com.tetrip.testapp', { permissions: ['android.permission.CAMERA'] })
   */
  async resetApp(
    packageId: string,
    {
      clearData = true,
      permissions = [],
      launch = true,
      extras,
      timeout = LAUNCH_TIMEOUT_MS,
    }: {
      clearData?: boolean
      permissions?: string[]
      launch?: boolean
      extras?: Record<string, ExtraValue>
      timeout?: number
    } = {}
  ): Promise<void> {
    return this.apps.resetApp(callerStack(), packageId, { clearData, permissions, launch, extras, timeout })
  }

  /**
   * Launches an app by package ID via the MAIN/LAUNCHER intent.
   * No need to know the specific Activity name.
   *
   * Pass `restart: true` to force-stop the app first (cold start without clearing data).
   *
   * `extras` are passed to the launch intent - a test build can read e.g. its
   * base URL from them. Apps read the intent when they start, so extras imply
   * a cold start (`restart: true`).
   *
   * @example
   * await device.launchApp('com.tetrip.testapp')
   * await device.launchApp('com.tetrip.testapp', { restart: true })
   * await device.launchApp('com.tetrip.testapp', { extras: { onboarding: false } })
   */
  async launchApp(
    packageId: string,
    {
      restart = false,
      extras,
      timeout = LAUNCH_TIMEOUT_MS,
    }: { restart?: boolean; extras?: Record<string, ExtraValue>; timeout?: number } = {}
  ): Promise<void> {
    return this.apps.launchApp(callerStack(), packageId, { restart, extras, timeout })
  }

  /**
   * Force-stops the app without clearing its data.
   * Use `resetApp()` instead if you also want to wipe storage.
   *
   * @example
   * await device.stopApp('com.tetrip.testapp')
   */
  async stopApp(packageId: string): Promise<void> {
    return this.apps.stopApp(packageId)
  }

  /**
   * Launches a specific Activity by component name and waits for the UI to appear.
   *
   * @example
   * await device.launchActivity('com.example.app/.LoginActivity')
   */
  async launchActivity(component: string, { timeout = LAUNCH_TIMEOUT_MS }: { timeout?: number } = {}): Promise<void> {
    return this.apps.launchActivity(callerStack(), component, timeout)
  }

  /**
   * Injects a hardware key event by name.
   *
   * @example
   * await device.pressKey('enter')
   * await device.pressKey('volume_up')
   */
  async pressKey(key: KeyCode): Promise<void> {
    const stack = callerStack()
    const res = await this.grpc.pressKey({ key })
    if (!res.success) throw userError(`pressKey(): ${res.error || `'${key}' was not delivered`}`, stack)
  }

  /**
   * Resolves on the next `'navigation'` event whose `toLabel` matches `to`.
   * Returns immediately if `to` is already the current screen label, so a
   * waitForNavigation issued after the transition has already fired still
   * settles.
   *
   * The label compared against `to` is the daemon's stripped destination
   * resource_id on `NAVIGATION` events, falling back to `StateDetector.label`
   * for events without a destination - both sources are populated for
   * Compose `Modifier.testTag` and native `android:id` screens alike.
   *
   * @example
   * await device.waitForNavigation({ to: 'screen_dashboard' })
   */
  waitForNavigation({ to, timeout = DEFAULT_TIMEOUT }: { to: string; timeout?: number }): Promise<void> {
    return this.deviceEvents.waitForNavigation(to, timeout)
  }

  /**
   * Snapshot: true if the soft keyboard is shown right now. The keyboard animates
   * in after a field is tapped - use waitForKeyboard() to wait for it.
   */
  async isKeyboardVisible(): Promise<boolean> {
    return (await this.grpc.getKeyboard()).visible
  }

  /**
   * Resolves once the soft keyboard is shown (or hidden, with `visible: false`).
   *
   * @example
   * await device.getById('input_email').tap()
   * await device.waitForKeyboard()
   */
  async waitForKeyboard({
    visible = true,
    timeout = DEFAULT_TIMEOUT,
  }: { visible?: boolean; timeout?: number } = {}): Promise<void> {
    const stack = callerStack()
    const deadline = Date.now() + timeout
    for (;;) {
      const state = await this.grpc.getKeyboard()
      if (state.visible === visible) return
      if (visible && state.kept_hidden) {
        throw userError(
          "waitForKeyboard(): tetrip keeps the soft keyboard hidden (`keyboard: 'hidden'` in tetrip.config.ts, " +
            "the default). Call device.setKeyboard('shown') first in a test that needs it.",
          stack
        )
      }
      if (Date.now() >= deadline) {
        throw userError(`waitForKeyboard(): keyboard still ${visible ? 'hidden' : 'shown'} after ${timeout}ms`, stack)
      }
      await this.waiter.nextChange(KEYBOARD_POLL_MS)
    }
  }

  /**
   * Lets the soft keyboard show (`'shown'`) or keeps it from showing (`'hidden'`)
   * for the rest of the test; the next test starts with `keyboard` from
   * tetrip.config.ts again. Hidden is the default: text still reaches fields,
   * and nothing slides in and moves the screen. Show it to test the keyboard
   * itself, or how a screen makes room for it.
   *
   * @example
   * await device.setKeyboard('shown')
   * await device.getById('input_email').tap()
   * await device.waitForKeyboard()
   */
  async setKeyboard(mode: KeyboardSetting): Promise<void> {
    const stack = callerStack()
    if (!this.keyboard.supported) {
      throw userError(
        'setKeyboard(): the daemon on the device is too old. Reinstall it with `npx tetrip install`, then `npx tetrip connect`.',
        stack
      )
    }
    const state = await this.grpc.setKeyboard({ keep_hidden: mode === 'hidden' })
    this.keyboard.current = mode
    if (mode === 'hidden' && !state.kept_hidden) {
      throw userError(
        "setKeyboard('hidden'): Android did not connect tetrip's accessibility service (Tetrip keyboard hider), " +
          'so the keyboard can still show. A device policy may block accessibility services.',
        stack
      )
    }
  }

  /** Dismisses the soft keyboard if shown; throws if it is still up afterwards. */
  async hideKeyboard(): Promise<void> {
    const stack = callerStack()
    const res = await this.grpc.hideKeyboard()
    if (!res.success) throw userError('hideKeyboard(): the soft keyboard is still shown', stack)
  }

  /** Takes a JPEG screenshot, hiding the soft keyboard first if visible. */
  async screenshot(deadlineMs?: number): Promise<Buffer> {
    return (await this[CAPTURE_VIEW](deadlineMs)).jpeg
  }

  /** @internal - screenshot() plus where the system bars are, for toHaveView. */
  async [CAPTURE_VIEW](deadlineMs?: number): Promise<{ jpeg: Buffer; systemBars: Rect[] }> {
    if (await this.isKeyboardVisible()) {
      await this.grpc.hideKeyboard()
      await this.idle(100, 1000)
    }
    const result = await this.grpc.screenshot(deadlineMs)
    return { jpeg: Buffer.from(result.jpeg), systemBars: result.system_bars }
  }

  /** @internal - screenshot exactly as the screen is, with no side effects. Used for trace captures. */
  async [CAPTURE_SCREEN](deadlineMs?: number): Promise<Buffer> {
    const result = await this.grpc.screenshot(deadlineMs)
    return Buffer.from(result.jpeg)
  }

  /**
   * Resolves once the UI has been quiet for 100ms after a scroll operation.
   *
   * @example
   * await device.getById('list_items').scroll({ direction: 'down' })
   * await device.waitForScrollIdle()
   */
  async waitForScrollIdle(timeout = 3000): Promise<void> {
    return this.idle(100, timeout)
  }

  /**
   * Resolves once the UI event stream has been quiet for `quietMs`.
   *
   * @example
   * await device.tap(someButton)
   * await device.idle()
   */
  async idle(quietMs = 300, timeout = DEFAULT_TIMEOUT): Promise<void> {
    const stack = callerStack()
    return new Promise((resolve, reject) => {
      const deadline = Date.now() + timeout
      let timer: ReturnType<typeof setTimeout>

      const settle = () => {
        clearTimeout(timer)
        timer = setTimeout(() => {
          this.events.off('event', onEvent)
          resolve()
        }, quietMs)
      }

      const onEvent = () => {
        if (Date.now() >= deadline) {
          clearTimeout(timer)
          this.events.off('event', onEvent)
          const message = `device.idle() timed out after ${timeout}ms`
          const err = new Error(message)
          err.stack = `${message}\n${stack}`
          reject(err)
          return
        }
        settle()
      }

      this.events.on('event', onEvent)
      settle()
    })
  }

  async disconnect(): Promise<void> {
    await this.permissions.restoreDialogLanguage()
    this.diagnosticsStream?.stop()
    this.events.stop()
    this.grpc.close()
    await this.api.close()
    await this.tunnel.close()
  }

  /**
   * Subscribe to daemon or synthetic device events.
   *
   * `NODE_APPEARED` / `NODE_DISAPPEARED` fire for every event whose diffs add /
   * remove a node, whatever its `type` - one screen change can fire both.
   *
   * A listener may be async. When it throws or its promise rejects, the test
   * fails with that error once its body finishes.
   *
   * @example
   * device.on('NODE_APPEARED', event => console.log(event.diffs))
   * device.on('permission', dialog => dialog.allow())
   */
  on<K extends keyof DeviceEventMap>(type: K, handler: DeviceEventMap[K]): void {
    this.deviceEvents.on(type, handler)
  }

  /** Remove a listener registered with `on()`. */
  off<K extends keyof DeviceEventMap>(type: K, handler: DeviceEventMap[K]): void {
    this.deviceEvents.off(type, handler)
  }

  /**
   * Waits for an event to fire and returns its value. Create the promise before
   * the action that triggers the event to avoid a race condition. Times out
   * after 5 s (TETRIP_ACTION_TIMEOUT) unless `timeout` is given.
   *
   * @example
   * const stablePromise = device.waitForEvent('FRAME_STABLE')
   * await device.getById('btn_submit').tap()
   * await stablePromise
   */
  waitForEvent<K extends keyof DeviceEventMap>(
    event: K,
    optionsOrPredicate?:
      | ((value: Parameters<DeviceEventMap[K]>[0]) => boolean | Promise<boolean>)
      | { predicate?: (value: Parameters<DeviceEventMap[K]>[0]) => boolean | Promise<boolean>; timeout?: number }
  ): Promise<Parameters<DeviceEventMap[K]>[0]> {
    return this.deviceEvents.waitForEvent(callerStack(), event, optionsOrPredicate)
  }

  /**
   * Resolves the next time a permission dialog appears.
   * Pass a permission name to wait for a specific dialog.
   *
   * @example
   * const [dialog] = await Promise.all([
   *   device.waitForPermission('camera'),
   *   device.getById('btn_open_camera').tap(),
   * ])
   * await dialog.allowWhileUsing()
   */
  waitForPermission(permission?: AndroidPermission, timeout = 10_000): Promise<PermissionDialog> {
    return this.deviceEvents.waitForPermission(callerStack(), permission, timeout)
  }

  /**
   * Grants a runtime permission to an app directly, bypassing the system dialog.
   * Useful for test setup when you don't want to test the permission flow itself.
   * A permission that does not exist on the device's API level (e.g.
   * `POST_NOTIFICATIONS` before Android 13) is skipped - what it guards is
   * allowed there by default.
   *
   * @example
   * await device.grantPermission('com.example.app', 'android.permission.CAMERA')
   */
  async grantPermission(packageId: string, permission: string): Promise<void> {
    return this.permissions.grant(callerStack(), packageId, permission)
  }

  /**
   * Revokes a runtime permission from an app.
   *
   * @example
   * await device.revokePermission('com.example.app', 'android.permission.CAMERA')
   */
  async revokePermission(packageId: string, permission: string): Promise<void> {
    return this.permissions.revoke(callerStack(), packageId, permission)
  }
}
