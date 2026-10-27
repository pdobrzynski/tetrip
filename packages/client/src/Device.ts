import { envNumber } from './utils/env.js'

const DEFAULT_TIMEOUT = envNumber('MOBLIGHT_ACTION_TIMEOUT', 5000)

import { EventEmitter } from 'events'
import { existsSync } from 'fs'
import path from 'path'
import { AdbTunnel } from './transport/AdbTunnel.js'
import { execAdb } from './transport/adb.js'
import { GrpcClient } from './transport/GrpcClient.js'
import { handshake } from './transport/handshake.js'
import { tokenFor, serialForwardedTo } from './transport/token.js'
import { EventStream, UIEvent, describeStreamFailure, eventTypes } from './session/EventStream.js'
import {
  PermissionDialog,
  AndroidPermission,
  detectPermissionDialog,
  isPermissionDialogPresent,
} from './session/PermissionDialog.js'
import { AnrDialog, detectAnrDialog, isAnrDialogPresent } from './session/AnrDialog.js'
import { describeFrontWindow, oldSdkWarningButton } from './session/SystemWarnings.js'
import type { AppFailure } from './session/AppFailure.js'
import { StateDetector, AccessibilityTree, AccessibilityNode } from './state/StateDetector.js'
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
} from './internal.js'
import { MockServer, NetworkEvent } from './api/MockServer.js'
import type {
  RecordedRequest,
  RecordedResponse,
  RouteHandler,
  RouteOptions,
  WaitForRequestOptions,
} from './api/Router.js'
import { apiConfigFromEnv, describeRequests, queryString, requestTarget } from './api/config.js'
import { CertificateAuthority } from './api/CertificateAuthority.js'
import { pointProxyAt } from './api/deviceProxy.js'
import { ConnectionOwners } from './api/ConnectionOwners.js'
import { DeviceInfo, detectDeviceInfo } from './platform/DeviceInfo.js'
import { FCM_SERVICE_ACCOUNT_ENV, Feature, unavailableReason } from './platform/Capabilities.js'
import { unsupported } from './platform/UnsupportedError.js'
import { RestoreRegistry, replayRestoreFile } from './platform/Restore.js'
import { ExtraValue, extraArgs, parseResolvedActivity, permissionExists, permissionMinSdk } from './platform/launch.js'
import {
  Orientation,
  ROTATION,
  NetworkProfile,
  consoleNetworkCommands,
  networkShape,
  parseActiveNetwork,
  parseCallState,
  parseAppLocales,
  parseNightMode,
  parseTopActivityState,
  parseWakefulness,
  settingValue,
} from './platform/system.js'
import { EmulatorConsole, consolePortOf } from './transport/EmulatorConsole.js'
import type { ConfigurationQuery, Rect } from './generated/device.js'
import {
  FLAG_INCLUDE_STOPPED_PACKAGES,
  NotificationInfo,
  parseBroadcastResult,
  parseNotifications,
} from './platform/notifications.js'
import { AppInfo, parseAppInfo } from './platform/appInfo.js'
import { explainInstallFailure, parseInstallResult } from './platform/install.js'
import { FCM_TOKEN_PATTERN, FcmSender, PushMessage, loadServiceAccount, tokenFromBody } from './push/Fcm.js'

export type NavigationEvent = { from: string; to: string; fromLabel: string; toLabel: string }

/** A device-level operation (lifecycle, settings, network, notifications), recorded in the trace. */
export type SystemEvent = { action: string; detail?: string; durationMs?: number }

type DeviceEventMap = {
  [K in UIEvent['type']]: (event: UIEvent) => void
} & {
  '*': (event: UIEvent) => void
  permission: (dialog: PermissionDialog) => void
  anr: (dialog: AnrDialog) => void
  /** The app under test crashed or stopped responding (see `Device.on`). */
  appFailure: (failure: AppFailure) => void
  action: (event: ActionEvent) => void
  navigation: (event: NavigationEvent) => void
  system: (event: SystemEvent) => void
  /** The app sent a request to the mock server and got a response (or a simulated failure). */
  request: (event: NetworkEvent) => void
}

export type DeviceEventType = keyof DeviceEventMap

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

/** Default wait for a launched app to reach the foreground - a cold start on a slow emulator takes ~10 s. */
const LAUNCH_TIMEOUT_MS = 20_000

/** How long simulateProcessDeath() waits for `am kill` to end the process. */
const PROCESS_KILL_WAIT_MS = 10_000

/** How long goOffline() / goOnline() wait for the device's network to change. */
const NETWORK_TIMEOUT_MS = 15_000

/** `TelephonyManager.CALL_STATE_*`. */
const CALL_IDLE = 0
const CALL_OFFHOOK = 2

/** Upper bound (s) for the remove-task destroy timeout after a `pm clear` - the system fires it after ~1 s. */
const REMOVE_TASK_WAIT_S = 3

/** How long a device setting (dark mode, font size) may take to reach every app - several seconds on a slow emulator. */
const CONFIG_TIMEOUT_MS = 15_000

/** How often a wait on device state (screen on/off, network, calls) re-checks it. */
const SHELL_POLL_MS = 100

/** Default wait for push delivery and FCM token registration - from under a second to tens of seconds. */
const PUSH_TIMEOUT_MS = 30_000

/** How often the logcat token lookup re-checks - and the notification waits, on a device without a notification listener. */
const NOTIFICATION_POLL_MS = 250

/** How long the daemon's notification listener may take to connect before the notification waits fall back to polling. */
const NOTIFICATION_LISTENER_MS = 2_000

/** Default wait for an APK install - large apps on a slow emulator take a minute or more. */
const INSTALL_TIMEOUT_MS = 120_000

/** Package of the status bar and the notification shade. */
const SYSTEM_UI = 'com.android.systemui'

/** How long one reconnect attempt waits for the daemon's channel. */
const RECONNECT_READY_MS = 2_000

export class Device {
  private readonly treeCache: TreeCache
  private readonly waiter: Waiter
  private readonly detector = new StateDetector()
  private readonly publicEmitter = new EventEmitter()
  private readonly stateLabels = new Map<string, string>()
  private _currentLabel: string | null = null
  private _permissionDialogOpen = false
  private _anrDialogOpen = false
  private currentHash: string | null = null
  /** The permission controller app and the languages it had before this session switched it to English. */
  private permissionLocale: { packageName: string; previous: string } | null = null
  /** The configured app under test, and packages started through launchApp / resetApp / launchActivity. */
  private readonly appPackages = new Set<string>()
  /**
   * Windows an app had when it was force-stopped. The tree can still show them
   * for a moment after the stop; the app is back only in a new window.
   */
  private readonly stoppedWindows = new Map<string, Set<number>>()
  /** When each package was last force-stopped (epoch ms). */

  /** FCM sender for sendPush(); created on first use. */
  private fcm: FcmSender | null = null

  /** Mock HTTP server for the app's API calls; started on first use. */
  private mock: MockServer | null = null
  /** While true (per test), cold launches pass the mock server's URL to the app. */
  private apiEnabled = false
  /** Unmatched requests already reported by CHECK_REQUESTS in this test. */
  private reportedUnmatched = 0
  /**
   * From the end of a test until the next one launches its app or starts its
   * body, requests to the mock server are dropped (see MockServer.quarantined).
   */
  private holdingRequests = false
  private readonly apiConfig = apiConfigFromEnv()
  /** Proxy mode settings the test file asked for (`makeTest({ api: { proxy } })`), for this test. */
  private testProxy: { hosts: string[]; inspect: string[] } | null = null
  /** This machine's CA, loaded on first use of proxy mode. */
  private ca: Promise<CertificateAuthority> | null = null

  /** @internal - diagnostics stream consumer; null when MOBLIGHT_DIAG is off. */
  private diagnosticsStream: DiagnosticsStreamConsumer | null = null

  private readonly emitAction = (e: ActionEvent) => this.publicEmitter.emit('action', e)

  /** @internal - used by `expect(...)` to emit synthesized assertion events into the trace. */
  readonly [RECORD_ACTION] = (e: ActionEvent): void => {
    this.emitAction(e)
  }

  /** @internal - used by the `request` fixture to put the test's own requests into the trace. */
  readonly [RECORD_REQUEST] = (e: NetworkEvent): void => {
    this.publicEmitter.emit('request', e)
  }

  private constructor(
    private readonly grpc: GrpcClient,
    private readonly events: EventStream,
    private readonly tunnel: AdbTunnel,
    /** What this device is: emulator or real device, API level, transport. Read once on connect. */
    readonly info: DeviceInfo,
    private readonly restore: RestoreRegistry
  ) {
    this.treeCache = new TreeCache(grpc)
    // The app under test from moblight.config (`app`) or MOBLIGHT_APP.
    if (process.env.MOBLIGHT_APP) this.appPackages.add(process.env.MOBLIGHT_APP)
    grpc.onTreeVersion = (version) => this.treeCache.requireVersion(version)
    this.waiter = new Waiter(events, this.treeCache)
    // The daemon may have restarted (versions reset) or missed updates meanwhile.
    events.on('reconnected', () => this.treeCache.invalidate())
    events.on('event', async (event: UIEvent) => {
      this.treeCache.applyEvent(event)
      for (const type of eventTypes(event)) this.publicEmitter.emit(type, event)
      this.publicEmitter.emit('*', event)
      if (event.app_failure && this.isAppUnderTest(event.app_failure.package_name)) {
        const f = event.app_failure
        const failure: AppFailure = {
          kind: f.kind === 'CRASH' ? 'crash' : 'anr',
          packageName: f.package_name,
          pid: f.pid,
          reason: f.reason,
          stacktrace: f.stacktrace,
          at: Date.now(),
        }
        this.waiter.recordAppFailure(failure)
        this.publicEmitter.emit('appFailure', failure)
        return
      }
      const permDialog = detectPermissionDialog(event, this.grpc, this.treeCache)
      if (permDialog && !this._permissionDialogOpen) {
        this._permissionDialogOpen = true
        this.publicEmitter.emit('permission', permDialog)
      }
      const anrDialog = detectAnrDialog(event, this.grpc, this.treeCache)
      if (anrDialog && !this._anrDialogOpen) {
        this._anrDialogOpen = true
        this.publicEmitter.emit('anr', anrDialog)
      }

      const prevHash = this.currentHash
      const prevLabel = this._currentLabel
      let tree: AccessibilityTree
      try {
        tree = await this.treeCache.get()
      } catch {
        // Daemon unreachable - waits and actions surface the error to the test.
        return
      }

      if (this._permissionDialogOpen && !isPermissionDialogPresent(tree)) this._permissionDialogOpen = false
      if (this._anrDialogOpen && !isAnrDialogPresent(tree)) this._anrDialogOpen = false

      const hash = this.detector.hash(tree)
      const label = event.destination || this.detector.label(tree)
      this.currentHash = hash

      if (!this.stateLabels.has(hash)) {
        this.stateLabels.set(hash, label)
      }
      this._currentLabel = label

      if (prevLabel !== null && label !== prevLabel) {
        this.publicEmitter.emit('navigation', {
          from: prevHash ?? hash,
          to: hash,
          fromLabel: prevLabel,
          toLabel: label,
        })
      }
    })
  }

  /**
   * Open a session against a daemon already running on the device. Both
   * options are optional:
   *
   * @param serial   ADB serial. Omit to use the first detected device.
   * @param timeout  How long to wait for the daemon's gRPC server to accept
   *                 connections, in ms. Default 15000.
   * @param port     Local TCP port the gRPC client connects to. Must match
   *                 the ADB forward set up by `moblight connect`. Default 7777.
   */
  static async connect(
    serial?: string,
    { timeout = 15_000, port = 7777 }: { timeout?: number; port?: number } = {}
  ): Promise<Device> {
    const resolvedSerial = serial ?? (await serialForwardedTo(port)) ?? (await execAdb(['get-serialno'])).stdout.trim()
    const tunnel = await AdbTunnel.open(resolvedSerial, port)
    const grpc = new GrpcClient(`localhost:${port}`, await tokenFor(port, resolvedSerial))
    try {
      await grpc.waitReady(timeout)
    } catch {
      throw new Error(
        `Could not connect to the moblight daemon on localhost:${port} within ${timeout}ms.\n` +
          `Make sure you ran: moblight connect`
      )
    }
    try {
      await handshake(grpc)
    } catch (err) {
      grpc.close()
      throw err
    }
    // Recovery after a dropped stream: an adb server restart removes the port
    // forward, so re-create it, then make sure the daemon still answers.
    const events = new EventStream(grpc, async () => {
      await AdbTunnel.open(resolvedSerial, port)
      await grpc.waitReady(RECONNECT_READY_MS)
      await handshake(grpc)
    })
    const info = await detectDeviceInfo(resolvedSerial, (script) => tunnel.shellScript(script))
    const leftovers = await replayRestoreFile(resolvedSerial)
    if (leftovers.length) {
      process.stderr.write(
        `[moblight] ${resolvedSerial}: undid changes left by an earlier run: ${leftovers.join(', ')}\n`
      )
    }
    const device = new Device(grpc, events, tunnel, info, new RestoreRegistry(resolvedSerial))
    await device.permissionDialogsInEnglish()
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
    return unavailableReason(feature, this.info) === null
  }

  /** Throws a readable UnsupportedError when `feature` is unavailable. */
  private requireFeature(feature: Feature, method: string, needs: string, stack: string): void {
    const reason = unavailableReason(feature, this.info)
    if (!reason) return
    throw unsupported(
      `${method} needs ${needs}.\n  ${reason}.\n  Run this test elsewhere, or skip it:  if (!device.supports('${feature}')) skip()`,
      stack
    )
  }

  /** Records a device-level operation in the trace. */
  private emitSystem(action: string, detail?: string, startedAt?: number): void {
    this.publicEmitter.emit('system', {
      action,
      ...(detail !== undefined && { detail }),
      ...(startedAt !== undefined && { durationMs: Date.now() - startedAt }),
    } satisfies SystemEvent)
  }

  /**
   * @internal - called by the fixtures at the end of each test body: throws
   * when the app sent requests no route matched, so the test fails.
   */
  [CHECK_REQUESTS](): void {
    const error = this.unmatchedRequestsError()
    if (!error) return
    this.reportedUnmatched = this.mock!.unmatched().length
    throw error
  }

  /**
   * @internal - called by the fixtures after every test: undoes the device-wide
   * changes the test made and clears the mock server. Returns problems to
   * report as warnings - it never throws, so the other fixtures still clean up.
   */
  async [END_TEST](): Promise<string[]> {
    const failed = await this.restore.runAll()
    const warnings = failed.map((f) => `could not undo ${f.key}: ${f.error}`)
    if (this.mock) {
      const late = this.mock.unmatched().length > this.reportedUnmatched ? this.unmatchedRequestsError() : null
      if (late) warnings.push(late.message)
      this.mock.reset()
    }
    this[HOLD_REQUESTS](true)
    this.reportedUnmatched = 0
    this.apiEnabled = false
    this.testProxy = null
    return warnings
  }

  /**
   * @internal - the fixtures hold requests while a test sets up (the previous
   * test's app may still be running) and let them through when its body starts.
   * Launching an app lets them through too: from then on they are the test's.
   */
  [HOLD_REQUESTS](hold: boolean): void {
    this.holdingRequests = hold
    if (this.mock) this.mock.quarantined = hold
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

  async waitFor(predicate: (tree: AccessibilityTree) => boolean, timeout = DEFAULT_TIMEOUT): Promise<void> {
    const stack = callerStack()
    return this.waiter.waitUntil(predicate, timeout, undefined, stack)
  }

  /** Low-level locator - compose any combination of query fields. */
  locator(query: LocatorQuery): Locator {
    return new Locator(query, this.waiter, this.treeCache, this.grpc, undefined, this.emitAction)
  }

  /** Find by Compose testTag / Android resource ID (suffix match). */
  getById(resourceId: string): Locator {
    return new Locator({ resourceId }, this.waiter, this.treeCache, this.grpc, undefined, this.emitAction)
  }

  /** Find by visible text label. */
  getByText(text: string): Locator {
    return new Locator({ text }, this.waiter, this.treeCache, this.grpc, undefined, this.emitAction)
  }

  /** Find by accessibility contentDescription. */
  getByContentDesc(contentDesc: string): Locator {
    return new Locator({ contentDesc }, this.waiter, this.treeCache, this.grpc, undefined, this.emitAction)
  }

  /**
   * Find by screen bounds. Supports an optional tolerance in pixels.
   *
   * @example
   * device.getByBounds({ left: 32, top: 540, right: 443, bottom: 596 })
   */
  getByBounds(bounds: BoundsQuery): Locator {
    return new Locator({ bounds }, this.waiter, this.treeCache, this.grpc, undefined, this.emitAction)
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
    return new BatchBuilder(this.treeCache, this.waiter, this.grpc, this.emitAction)
  }

  // ── App lifecycle and interruptions ────────────────────────────────────────

  /**
   * Sends the app to the background, like pressing Home. Resolves once no
   * launched app is on screen.
   *
   * @example
   * await device.background()
   * await device.foreground('com.nova.testapp')
   */
  async background({ timeout = DEFAULT_TIMEOUT }: { timeout?: number } = {}): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    await this.tunnel.shell('input', 'keyevent', 'KEYCODE_HOME')
    this.treeCache.invalidate()
    await this.waiter.waitUntil(
      (tree) => !tree.nodes.some((n) => this.appPackages.has(n.package_name ?? '')),
      timeout,
      'background() - waiting for the app to leave the screen',
      stack
    )
    this.emitSystem('background', undefined, startedAt)
  }

  /**
   * Brings the app's existing task back to the front, like tapping its launcher
   * icon - the app resumes where it was, it does not cold-start.
   */
  async foreground(packageId: string, { timeout = LAUNCH_TIMEOUT_MS }: { timeout?: number } = {}): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    const label = `foreground(${packageId})`
    this.appPackages.add(packageId)
    await this.startLauncherActivity(packageId, label, stack)
    await this.waitForForeground(packageId, timeout, label, stack)
    this.emitSystem('foreground', packageId, startedAt)
  }

  /**
   * Simulates Android killing the app while it is in the background (low
   * memory), then returns to it. The app must restore its state - screen,
   * inputs, scroll position - from what it saved. Unlike `stopApp()` (a
   * force-stop, which also removes the task), the task and its saved state are kept.
   *
   * @example
   * await device.getById('input_saved').type('draft')
   * await device.simulateProcessDeath('com.nova.testapp')
   * await expect(device.getById('input_saved')).toHaveText('draft')
   */
  async simulateProcessDeath(
    packageId: string,
    { timeout = LAUNCH_TIMEOUT_MS }: { timeout?: number } = {}
  ): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    const label = `simulateProcessDeath(${packageId})`
    this.appPackages.add(packageId)
    await this.tunnel.shell('input', 'keyevent', 'KEYCODE_HOME')
    this.treeCache.invalidate()
    await this.waiter.waitUntil(
      (tree) => !tree.nodes.some((n) => n.package_name === packageId),
      DEFAULT_TIMEOUT,
      `${label} - waiting for the app to leave the screen`,
      stack
    )
    // `am kill` only kills a process Android considers safe to kill, which an app
    // just sent to the background becomes a moment later - so repeat it.
    const until = Date.now() + PROCESS_KILL_WAIT_MS
    for (;;) {
      await this.tunnel.shell('am', 'kill', packageId)
      if (!(await this.isProcessAlive(packageId))) break
      if (Date.now() >= until) {
        throw userError(
          `${label}: the system did not kill the app's process. \`am kill\` only kills background processes, ` +
            'and some vendor builds ignore it.',
          stack
        )
      }
      await new Promise((r) => setTimeout(r, 250))
    }
    await this.startLauncherActivity(packageId, label, stack)
    await this.waitForForeground(packageId, timeout, label, stack)
    this.emitSystem('simulateProcessDeath', packageId, startedAt)
  }

  /**
   * Rotates the screen and turns auto-rotate off. Restored after the test.
   * Rejects if the display does not rotate - e.g. the app locks its orientation.
   *
   * @example
   * await device.rotate('landscape')
   */
  async rotate(orientation: Orientation, { timeout = DEFAULT_TIMEOUT }: { timeout?: number } = {}): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    const rotation = ROTATION[orientation]
    const [auto, user] = await Promise.all([
      this.tunnel.shell('settings', 'get', 'system', 'accelerometer_rotation'),
      this.tunnel.shell('settings', 'get', 'system', 'user_rotation'),
    ])
    await this.restore.register({
      key: 'rotation',
      undo: [
        this.restoreSetting('system', 'user_rotation', settingValue(user)),
        this.restoreSetting('system', 'accelerometer_rotation', settingValue(auto)),
      ],
    })
    await this.tunnel.shell('settings', 'put', 'system', 'accelerometer_rotation', '0')
    await this.tunnel.shell('settings', 'put', 'system', 'user_rotation', String(rotation))
    await this.awaitConfiguration(
      { rotation },
      timeout,
      `rotate('${orientation}'): the display did not rotate within ${timeout}ms - does the app lock its orientation?`,
      stack
    )
    this.treeCache.invalidate()
    this.emitSystem('rotate', orientation, startedAt)
  }

  /**
   * Turns the screen off and locks the device. `unlock()` wakes it again (only
   * without a secure lock - PIN, pattern, password). Restored after the test.
   */
  async lock({ timeout = DEFAULT_TIMEOUT }: { timeout?: number } = {}): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    await this.restore.register({
      key: 'screen lock',
      undo: [{ shell: ['input', 'keyevent', 'KEYCODE_WAKEUP'] }, { shell: ['wm', 'dismiss-keyguard'] }],
    })
    await this.tunnel.shell('input', 'keyevent', 'KEYCODE_SLEEP')
    // The screen reports "Dozing" before the app is paused; wait until the top activity has left RESUMED too.
    await this.pollShell(
      'dumpsys power | grep mWakefulness=; dumpsys activity activities | grep -m1 " state="',
      (out) => parseWakefulness(out) !== 'Awake' && parseTopActivityState(out) !== 'RESUMED',
      timeout,
      `lock(): the screen did not turn off within ${timeout}ms`,
      stack
    )
    this.emitSystem('lock', undefined, startedAt)
  }

  /** Wakes the screen and dismisses the keyguard. Works only without a secure lock (PIN, pattern, password). */
  async unlock({ timeout = DEFAULT_TIMEOUT }: { timeout?: number } = {}): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    await this.tunnel.shell('input', 'keyevent', 'KEYCODE_WAKEUP')
    await this.tunnel.shell('wm', 'dismiss-keyguard')
    await this.pollShell(
      'dumpsys power | grep mWakefulness=',
      (out) => parseWakefulness(out) === 'Awake',
      timeout,
      `unlock(): the screen did not turn on within ${timeout}ms`,
      stack
    )
    await this.restore.forget('screen lock')
    this.treeCache.invalidate()
    this.emitSystem('unlock', undefined, startedAt)
  }

  /**
   * Opens a deep link (`VIEW` intent). Pass the app's package to send it to
   * that app only and wait until the app is on screen.
   *
   * @example
   * await device.openDeepLink('nova://detail/3', 'com.nova.testapp')
   */
  async openDeepLink(
    url: string,
    packageId?: string,
    { timeout = LAUNCH_TIMEOUT_MS }: { timeout?: number } = {}
  ): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    const label = `openDeepLink(${url})`
    if (packageId) this.relaunching(packageId)
    const out = await this.tunnel.shell(
      'am',
      'start',
      '-W',
      '-a',
      'android.intent.action.VIEW',
      '-d',
      url,
      ...(packageId ? [packageId] : [])
    )
    if (/^Error|Exception/m.test(out)) throw userError(`${label} failed: ${out.trim()}`, stack)
    if (packageId) await this.waitForForeground(packageId, timeout, label, stack)
    this.emitSystem('openDeepLink', url, startedAt)
  }

  // ── Device settings (restored after each test) ─────────────────────────────

  /** Switches the system to dark (or light) mode. Restored after the test. */
  async setDarkMode(dark: boolean, { timeout = CONFIG_TIMEOUT_MS }: { timeout?: number } = {}): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    const current = parseNightMode(await this.tunnel.shell('cmd', 'uimode', 'night'))
    await this.restore.register({
      key: 'dark mode',
      undo: [{ shell: ['cmd', 'uimode', 'night', current === 'yes' || current === 'auto' ? current : 'no'] }],
    })
    await this.tunnel.shell('cmd', 'uimode', 'night', dark ? 'yes' : 'no')
    await this.awaitConfiguration(
      { night: dark },
      timeout,
      `setDarkMode(${dark}): the device did not switch within ${timeout}ms`,
      stack
    )
    this.treeCache.invalidate()
    this.emitSystem('setDarkMode', String(dark), startedAt)
  }

  /** Sets the system font size (1.0 is the default; Android offers up to 2.0). Restored after the test. */
  async setFontScale(scale: number, { timeout = CONFIG_TIMEOUT_MS }: { timeout?: number } = {}): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    const current = settingValue(await this.tunnel.shell('settings', 'get', 'system', 'font_scale'))
    await this.restore.register({ key: 'font scale', undo: [this.restoreSetting('system', 'font_scale', current)] })
    await this.tunnel.shell('settings', 'put', 'system', 'font_scale', String(scale))
    await this.awaitConfiguration(
      { font_scale: scale },
      timeout,
      `setFontScale(${scale}): the device did not apply it within ${timeout}ms`,
      stack
    )
    this.treeCache.invalidate()
    this.emitSystem('setFontScale', String(scale), startedAt)
  }

  /** Undo step that puts a setting back to `value`, or deletes it when it was unset. */
  private restoreSetting(namespace: 'system' | 'global' | 'secure', name: string, value: string | null) {
    return {
      shell: value === null ? ['settings', 'delete', namespace, name] : ['settings', 'put', namespace, name, value],
    }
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
    const stack = callerStack()
    this.requireFeature('emulator.console', 'simulateIncomingCall()', 'the Android Emulator console', stack)
    const startedAt = Date.now()
    await this.restore.register({ key: `call ${number}`, undo: [{ console: `gsm cancel ${number}` }] })
    await this.emulatorConsole().run(`gsm call ${number}`)
    // The radio reports the call ringing before Telecom has taken it - only then does the call button answer it.
    await this.pollShell(
      'dumpsys telecom | grep -m1 -E "Call id=[^,]*, state=RINGING"',
      (out) => out.includes('state=RINGING'),
      DEFAULT_TIMEOUT,
      `simulateIncomingCall(${number}): the call did not ring`,
      stack
    )
    this.emitSystem('simulateIncomingCall', number, startedAt)
  }

  /** Answers the ringing call, like pressing the call button, and resolves once it is connected. */
  async answerCall(): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    await this.tunnel.shell('input', 'keyevent', 'KEYCODE_CALL')
    await this.waitForCallState(CALL_OFFHOOK, 'answerCall(): the call was not answered - is one ringing?', stack)
    this.emitSystem('answerCall', undefined, startedAt)
  }

  /** Ends the call from `number` - ringing or answered - as if the caller hung up (emulator only). */
  async endCall(number: string): Promise<void> {
    const stack = callerStack()
    this.requireFeature('emulator.console', 'endCall()', 'the Android Emulator console', stack)
    const startedAt = Date.now()
    await this.emulatorConsole().run(`gsm cancel ${number}`)
    await this.waitForCallState(CALL_IDLE, `endCall(${number}): the call did not end`, stack)
    await this.restore.forget(`call ${number}`)
    this.emitSystem('endCall', number, startedAt)
  }

  /** Delivers an SMS from `number` to the device (emulator only). */
  async simulateSms(number: string, text: string): Promise<void> {
    const stack = callerStack()
    this.requireFeature('emulator.console', 'simulateSms()', 'the Android Emulator console', stack)
    const startedAt = Date.now()
    await this.emulatorConsole().run(`sms send ${number} ${text}`)
    this.emitSystem('simulateSms', `${number}: ${text}`, startedAt)
  }

  private waitForCallState(state: number, message: string, stack: string, timeout = DEFAULT_TIMEOUT): Promise<void> {
    return this.pollShell(
      'dumpsys telephony.registry | grep -m1 mCallState=',
      (out) => parseCallState(out) === state,
      timeout,
      message,
      stack
    )
  }

  private emulatorConsole(): EmulatorConsole {
    return new EmulatorConsole(consolePortOf(this.info.serial)!)
  }

  /** Resolves once the device configuration matches `query`: the daemon receives it as every app does. */
  private async awaitConfiguration(
    query: Omit<ConfigurationQuery, 'timeout_ms'>,
    timeout: number,
    message: string,
    stack: string
  ): Promise<void> {
    if (!(await this.grpc.awaitConfiguration({ ...query, timeout_ms: timeout })).success)
      throw userError(message, stack)
  }

  /** Re-runs a fixed shell script until `done(output)`, at most `timeout` ms. */
  private async pollShell(
    script: string,
    done: (output: string) => boolean,
    timeout: number,
    message: string,
    stack: string
  ): Promise<void> {
    const until = Date.now() + timeout
    // The scripts end in `grep`, which exits 1 when nothing matches yet - that means "not yet", not an error.
    while (!done(await this.tunnel.shellScript(`${script}; true`))) {
      if (Date.now() >= until) throw userError(message, stack)
      await new Promise((r) => setTimeout(r, SHELL_POLL_MS))
    }
  }

  // ── Network conditions ─────────────────────────────────────────────────────

  /**
   * Turns Wi-Fi and mobile data off, and makes moblight's mock server refuse
   * requests too (its traffic runs over adb, which stays up). Restored after
   * the test. Not available over adb Wi-Fi, which would cut the test session.
   *
   * @example
   * await device.goOffline()
   * await expect(device.getById('network_banner')).toBeVisible()
   * await device.goOnline()
   */
  async goOffline({ timeout = NETWORK_TIMEOUT_MS }: { timeout?: number } = {}): Promise<void> {
    const stack = callerStack()
    this.requireFeature('network.offline', 'goOffline()', 'a USB (or local emulator) connection', stack)
    const startedAt = Date.now()
    const [wifi, data] = await Promise.all([
      this.tunnel.shell('settings', 'get', 'global', 'wifi_on'),
      this.tunnel.shell('settings', 'get', 'global', 'mobile_data'),
    ])
    await this.restore.register({
      key: 'network',
      undo: [
        { shell: ['svc', 'wifi', settingValue(wifi) === '0' ? 'disable' : 'enable'] },
        { shell: ['svc', 'data', settingValue(data) === '0' ? 'disable' : 'enable'] },
      ],
    })
    this.mock?.setConditions({ offline: true })
    await this.tunnel.shellScript('svc wifi disable; svc data disable')
    await this.pollShell(
      'dumpsys connectivity | grep -m1 "Active default network"',
      (out) => parseActiveNetwork(out) === null,
      timeout,
      `goOffline(): the device still had a network after ${timeout}ms`,
      stack
    )
    this.emitSystem('goOffline', undefined, startedAt)
  }

  /** Turns Wi-Fi and mobile data back on and waits until the device has a network again. */
  async goOnline({ timeout = NETWORK_TIMEOUT_MS }: { timeout?: number } = {}): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    this.mock?.setConditions({ offline: false })
    await this.tunnel.shellScript('svc wifi enable; svc data enable')
    await this.pollShell(
      'dumpsys connectivity | grep -m1 "Active default network"',
      (out) => parseActiveNetwork(out) !== null,
      timeout,
      `goOnline(): the device had no network after ${timeout}ms`,
      stack
    )
    this.emitSystem('goOnline', undefined, startedAt)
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
  async setNetworkProfile(
    profile: NetworkProfile | { downKbps?: number; upKbps?: number; latencyMs?: number }
  ): Promise<void> {
    const stack = callerStack()
    const shape = networkShape(profile)
    if (!this.supports('network.throttle') && !this.apiEnabled) {
      this.requireFeature(
        'network.throttle',
        'setNetworkProfile()',
        'the Android Emulator console (or mock server traffic, see device.route())',
        stack
      )
    }
    const startedAt = Date.now()
    if (this.supports('network.throttle')) {
      await this.restore.register({
        key: 'network profile',
        undo: [{ console: 'network speed full' }, { console: 'network delay none' }],
      })
      await this.emulatorConsole().run(...consoleNetworkCommands(shape))
    }
    this.mock?.setConditions({
      latencyMs: Math.round((shape.minLatencyMs + shape.maxLatencyMs) / 2),
      downKbps: shape.downKbps,
    })
    this.emitSystem('setNetworkProfile', typeof profile === 'string' ? profile : JSON.stringify(profile), startedAt)
  }

  // ── API mocking ────────────────────────────────────────────────────────────

  /**
   * Answers the app's HTTP requests matching `spec` - `'POST /login'`,
   * `'GET /items/:id'`, `'/health'` (any method), `'GET /files/*'`,
   * `'GET /items?page=2'` (these query parameters, others ignored). The most
   * recently added matching route wins; `times` limits how often it answers,
   * `match` which requests it takes (e.g. by body).
   *
   * The app must send its requests to the base URL moblight passes as a launch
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
    const mock = await this[ENABLE_API]()
    mock.route(spec, response, options)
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
   * expect(req.json()).toEqual({ email: 'user@nova.test', password: 'wrong' })
   *
   * await device.waitForRequest('GET /search', { match: (req) => req.query.q === 'dune' })
   */
  async waitForRequest(spec: string, options: WaitForRequestOptions = {}): Promise<RecordedRequest> {
    return this.awaitRequest(spec, options, callerStack(), (request) => request)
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
   * expect(res?.request.json()).toEqual({ email: 'user@nova.test', password: 'wrong' })
   */
  async waitForResponse(spec: string, options: WaitForRequestOptions = {}): Promise<RecordedResponse | null> {
    return this.awaitRequest(spec, options, callerStack(), (request) => request.response)
  }

  private async awaitRequest<T>(
    spec: string,
    { timeout = DEFAULT_TIMEOUT, match }: WaitForRequestOptions,
    stack: string,
    then: (request: RecordedRequest) => T | Promise<T>
  ): Promise<T> {
    const mock = await this[ENABLE_API]()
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

  /** Every request the app sent to the mock server during this test, oldest first. */
  requests(): RecordedRequest[] {
    return this.mock?.requests() ?? []
  }

  /**
   * @internal - starts the mock server (once per device) and makes the next
   * cold launches pass its URL to the app. The fixtures call it for
   * `makeTest({ api: true })`; `route()` and `waitForRequest()` call it too.
   */
  async [ENABLE_API](proxy?: { hosts?: string[]; inspect?: string[] }): Promise<MockServer> {
    if (proxy) this.testProxy = { hosts: lower(proxy.hosts), inspect: lower(proxy.inspect) }
    if (!this.mock) {
      const mock = await MockServer.start()
      try {
        await this.tunnel.adb('reverse', `tcp:${this.apiConfig.devicePort}`, `tcp:${mock.port}`)
      } catch (err) {
        await mock.close()
        throw err
      }
      mock.onExchange = (event) => this.publicEmitter.emit('request', this.markOtherApps(event))
      mock.quarantined = this.holdingRequests
      this.mock = mock
    }
    const settings = this.proxySettings
    this.mock.configureProxy(settings && { ...settings, ca: await this.certificateAuthority() })
    if (settings) {
      // Every app on the device uses the proxy: tell their requests apart.
      this.mock.identifyApps(
        new ConnectionOwners((script) => this.tunnel.shellScript(script), this.apiConfig.devicePort)
      )
      await pointProxyAt((...args) => this.tunnel.shell(...args), this.restore, this.apiConfig.devicePort)
    }
    this.apiEnabled = true
    return this.mock
  }

  /** Flags a request another app sent - not one this session launched - so traces can set it apart. */
  private markOtherApps(event: NetworkEvent): NetworkEvent {
    if (!event.app || event.app.split(',').some((p) => this.appPackages.has(p))) return event
    return { ...event, otherApp: true }
  }

  /** Proxy mode's hosts for this test - the test file's, else moblight.config's - or null without proxy mode. */
  private get proxySettings(): { hosts: string[]; inspect: string[] } | null {
    return this.testProxy ?? this.apiConfig.proxy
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

  /** The base URL the app reaches the mock server on, e.g. `http://localhost:8765`. */
  get apiBaseUrl(): string {
    return `http://localhost:${this.apiConfig.devicePort}`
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
   * await device.broadcast(APP, 'com.nova.testapp.debug.POST_NOTIFICATION', {
   *   title: 'Order shipped', deeplink: 'nova://detail/3',
   * })
   */
  async broadcast(
    packageId: string,
    action: string,
    extras: Record<string, ExtraValue> = {}
  ): Promise<{ code: number; data: string | null }> {
    const stack = callerStack()
    const startedAt = Date.now()
    const out = await this.tunnel.shell(
      'am',
      'broadcast',
      '-f',
      String(FLAG_INCLUDE_STOPPED_PACKAGES),
      '-p',
      packageId,
      '-a',
      action,
      ...extraArgs(extras)
    )
    const result = parseBroadcastResult(out)
    if (!result) throw userError(`broadcast(${action}) failed: ${out.trim()}`, stack)
    this.emitSystem(
      'broadcast',
      `${action} → ${result.code}${result.data !== null ? ` "${result.data}"` : ''}`,
      startedAt
    )
    return result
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
    const stack = callerStack()
    const startedAt = Date.now()
    await this.restore.register({ key: 'notification shade', undo: [{ shell: ['cmd', 'statusbar', 'collapse'] }] })
    await this.tunnel.shell('cmd', 'statusbar', 'expand-notifications')
    this.treeCache.invalidate()
    await this.waiter.waitUntil(
      (tree) => hasSystemUi(tree.nodes),
      timeout,
      'openNotifications() - waiting for the notification shade to open',
      stack
    )
    this.emitSystem('openNotifications', undefined, startedAt)
  }

  /** Closes the notification shade and resolves once it is gone. */
  async closeNotifications({ timeout = DEFAULT_TIMEOUT }: { timeout?: number } = {}): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    await this.tunnel.shell('cmd', 'statusbar', 'collapse')
    this.treeCache.invalidate()
    await this.waiter.waitUntil(
      (tree) => !hasSystemUi(tree.nodes),
      timeout,
      'closeNotifications() - waiting for the notification shade to close',
      stack
    )
    await this.restore.forget('notification shade')
    this.emitSystem('closeNotifications', undefined, startedAt)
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
    const all = parseNotifications(await this.tunnel.shell('dumpsys', 'notification', '--noredact'))
    return packageId ? all.filter((n) => n.packageName === packageId) : all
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
    match: string | RegExp | ((n: NotificationInfo) => boolean),
    { timeout = DEFAULT_TIMEOUT }: { timeout?: number } = {}
  ): Promise<NotificationInfo> {
    const stack = callerStack()
    const test =
      typeof match === 'function'
        ? match
        : (n: NotificationInfo) => (typeof match === 'string' ? n.title === match : match.test(n.title ?? ''))
    const until = Date.now() + timeout
    let seen = await this.notificationChanges(-1, NOTIFICATION_LISTENER_MS)
    for (;;) {
      const posted = await this.listNotifications(packageId)
      const found = posted.find(test)
      if (found) return found
      if (Date.now() >= until) {
        const list = posted.length
          ? posted.map((n) => `    "${n.title ?? ''}"  ${n.text ?? ''}  (channel ${n.channel})`).join('\n')
          : '    none'
        const what = typeof match === 'function' ? 'the predicate' : String(match)
        throw userError(
          `Timed out after ${timeout}ms waiting for a notification from ${packageId} matching ${what}\n  Posted now:\n${list}`,
          stack
        )
      }
      seen = await this.nextNotificationChange(seen, until)
    }
  }

  /**
   * Removes `packageId`'s notifications. Android lets only the app itself
   * cancel them, so this **stops the app** (`am force-stop`), which makes the
   * system cancel them - call it before launching the app. Resolves once they are gone.
   */
  async clearNotifications(packageId: string, { timeout = DEFAULT_TIMEOUT }: { timeout?: number } = {}): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    this.relaunching(packageId)
    const until = Date.now() + timeout
    let seen = await this.notificationChanges(-1, NOTIFICATION_LISTENER_MS)
    await this.forceStop(packageId)
    while ((await this.listNotifications(packageId)).length > 0) {
      if (Date.now() >= until) {
        throw userError(`clearNotifications(${packageId}): notifications were still posted after ${timeout}ms`, stack)
      }
      seen = await this.nextNotificationChange(seen, until)
    }
    this.emitSystem('clearNotifications', packageId, startedAt)
  }

  // ── Push messages (FCM) ────────────────────────────────────────────────────

  /**
   * Sends a real push message through Firebase Cloud Messaging to the device
   * with `token`. Needs Google Play services on the device and a Firebase
   * service account key (`push.fcm.serviceAccount` in moblight.config, or the
   * `MOBLIGHT_FCM_SERVICE_ACCOUNT` environment variable); check with
   * `device.supports('push.fcm')`. Resolves when FCM accepted the message -
   * delivery takes from under a second to tens of seconds.
   *
   * @example
   * await device.sendPush({ token, title: 'Order shipped', data: { deeplink: 'nova://detail/3' } })  // notification message
   * await device.sendPush({ token, data: { title: 'Flash sale', text: '20% off' } })                  // data message
   */
  async sendPush(message: PushMessage): Promise<string> {
    const stack = callerStack()
    this.requireFeature('push.fcm', 'sendPush()', 'Google Play services and a Firebase service account key', stack)
    const startedAt = Date.now()
    let name: string
    try {
      this.fcm ??= new FcmSender(loadServiceAccount(process.env[FCM_SERVICE_ACCOUNT_ENV]!))
      name = await this.fcm.send(message)
    } catch (err) {
      throw userError(`sendPush(): ${(err as Error).message}`, stack)
    }
    const kind = message.title !== undefined || message.body !== undefined ? 'notification' : 'data'
    this.emitSystem('sendPush', `${kind}: ${message.title ?? JSON.stringify(message.data ?? {})}`, startedAt)
    return name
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
    const stack = callerStack()
    const startedAt = Date.now()
    let token: string | null
    if (logcat) {
      token = await this.fcmTokenFromLogcat(logcat.packageId, logcat.tag, timeout, stack)
    } else {
      const req = await this.waitForRequest(request, { timeout })
      token = tokenFromBody(req.body)
      if (!token) {
        throw userError(
          `waitForFcmToken(): ${request} arrived but its body has no FCM token: ${req.body.slice(0, 200)}`,
          stack
        )
      }
    }
    this.emitSystem('waitForFcmToken', `${token.slice(0, 12)}…`, startedAt)
    return token
  }

  private async fcmTokenFromLogcat(packageId: string, tag: string, timeout: number, stack: string): Promise<string> {
    const until = Date.now() + timeout
    for (;;) {
      const pid = (await this.tunnel.shell('pidof', packageId)).trim().split(/\s+/)[0]
      if (pid) {
        const log = await this.tunnel.shell('logcat', '-d', '-v', 'raw', `--pid=${pid}`, '-s', `${tag}:*`)
        const tokens = log.match(new RegExp(FCM_TOKEN_PATTERN.source, 'g'))
        if (tokens?.length) return tokens[tokens.length - 1]!
      }
      if (Date.now() >= until) {
        throw userError(
          `waitForFcmToken(): no FCM token in ${packageId}'s log (tag ${tag}) after ${timeout}ms` +
            (pid ? '' : ` - ${packageId} is not running`),
          stack
        )
      }
      await new Promise((r) => setTimeout(r, NOTIFICATION_POLL_MS))
    }
  }

  /**
   * How often notifications changed so far, once the count exceeds `after` (-1:
   * at once), as the daemon's notification listener reports them; null when the
   * listener is unavailable or `timeout` passed.
   */
  private async notificationChanges(after: number, timeout: number): Promise<number | null> {
    const res = await this.grpc.awaitNotificationChange({ after, timeout_ms: Math.max(0, timeout) })
    return res.available ? res.changes : null
  }

  /**
   * Waits for the next notification change after `seen` (at most until `until`)
   * and returns the new count. Without a listener (`seen` null) - some vendor
   * builds refuse it - it re-checks after NOTIFICATION_POLL_MS instead.
   */
  private async nextNotificationChange(seen: number | null, until: number): Promise<number | null> {
    if (seen === null) {
      await new Promise((r) => setTimeout(r, NOTIFICATION_POLL_MS))
      return null
    }
    return (await this.notificationChanges(seen, until - Date.now())) ?? seen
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
    const stack = callerStack()
    const startedAt = Date.now()
    await this.uninstallApp(packageId)
    await this.install(packageId, apk, [...(grantPermissions ? ['-g'] : [])], timeout, 'installApp', stack)
    this.emitSystem('installApp', `${packageId} ← ${apkLabel(apk)}`, startedAt)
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
    const stack = callerStack()
    const startedAt = Date.now()
    const flags = ['-r', ...(downgrade ? ['-d'] : []), ...(grantPermissions ? ['-g'] : [])]
    await this.install(packageId, apk, flags, timeout, 'updateApp', stack)
    this.emitSystem('updateApp', `${packageId} ← ${apkLabel(apk)}`, startedAt)
  }

  /** Uninstalls `packageId` with its data; does nothing when it is not installed. */
  async uninstallApp(packageId: string): Promise<void> {
    const startedAt = Date.now()
    this.relaunching(packageId)
    if (!(await this.appInfo(packageId))) return
    await this.tunnel.shell('pm', 'uninstall', packageId)
    this.treeCache.invalidate()
    this.emitSystem('uninstallApp', packageId, startedAt)
  }

  /**
   * The installed app's version and build flags, or null when it is not installed.
   *
   * @example
   * const info = await device.appInfo(APP)   // { versionCode: 2, versionName: '2.0', debuggable: true, installer: null, … }
   */
  async appInfo(packageId: string): Promise<AppInfo | null> {
    return parseAppInfo(packageId, await this.tunnel.shell('dumpsys', 'package', packageId))
  }

  private async install(
    packageId: string,
    apk: string | string[],
    flags: string[],
    timeout: number,
    method: string,
    stack: string
  ): Promise<void> {
    const apks = Array.isArray(apk) ? apk : [apk]
    const label = `${method}(${packageId}, ${apkLabel(apk)})`
    const missing = apks.filter((f) => !existsSync(f))
    if (missing.length) throw userError(`${label}: ${missing.join(', ')} does not exist`, stack)
    // Installing kills the app's process; that is not a crash.
    this.relaunching(packageId)
    const args = [
      ...(this.tunnel.serial ? ['-s', this.tunnel.serial] : []),
      apks.length > 1 ? 'install-multiple' : 'install',
      ...flags,
      ...apks.map((f) => path.resolve(f)),
    ]
    let output: string
    try {
      const { stdout, stderr } = await execAdb(args, { timeout })
      output = `${stdout}\n${stderr}`
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; killed?: boolean; message: string }
      if (e.killed) throw userError(`${label}: timed out after ${timeout}ms`, stack)
      output = `${e.stdout ?? ''}\n${e.stderr ?? ''}\n${e.message}`
    }
    const result = parseInstallResult(output)
    if (!result.ok) {
      const why = explainInstallFailure(result.code)
      throw userError(
        `${label} failed: ${result.code}${result.detail ? ` (${result.detail})` : ''}${why ? `\n  ${why}` : ''}`,
        stack
      )
    }
    this.treeCache.invalidate()
    this.waiter.clearAppFailure()
    if (!(await this.appInfo(packageId))) {
      throw userError(`${label}: the install succeeded but ${packageId} is not installed - is it the right APK?`, stack)
    }
  }

  async goBack(): Promise<void> {
    const stack = callerStack()
    const res = await this.grpc.goBack()
    if (!res.success) throw userError('goBack(): the Back action was not delivered', stack)
    this.emitAction({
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
   * await device.resetApp('com.nova.testapp')
   * await device.resetApp('com.nova.testapp', { clearData: false })
   * await device.resetApp('com.nova.testapp', { permissions: ['android.permission.CAMERA'] })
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
    const stack = callerStack()
    this.relaunching(packageId)
    await this.forceStop(packageId)
    this[HOLD_REQUESTS](false)
    if (clearData) await this.clearData(packageId)
    for (const permission of permissions) {
      if (!permissionExists(permission, this.info.sdkInt)) continue
      const out = await this.tunnel.shell('pm', 'grant', packageId, permission)
      if (out.trim()) throw userError(`resetApp(${packageId}): granting ${permission} failed: ${out.trim()}`, stack)
    }
    if (!launch) return
    await this.launchAfterStop(packageId, timeout, `resetApp(${packageId})`, stack, this.launchExtras(extras))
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
   * await device.launchApp('com.nova.testapp')
   * await device.launchApp('com.nova.testapp', { restart: true })
   * await device.launchApp('com.nova.testapp', { extras: { onboarding: false } })
   */
  async launchApp(
    packageId: string,
    {
      restart = false,
      extras,
      timeout = LAUNCH_TIMEOUT_MS,
    }: { restart?: boolean; extras?: Record<string, ExtraValue>; timeout?: number } = {}
  ): Promise<void> {
    const stack = callerStack()
    this.relaunching(packageId)
    const label = `launchApp(${packageId})`
    const allExtras = this.launchExtras(extras)
    if (restart || extras !== undefined) {
      await this.forceStop(packageId)
      this[HOLD_REQUESTS](false)
      await this.launchAfterStop(packageId, timeout, label, stack, allExtras)
      return
    }
    this[HOLD_REQUESTS](false)
    // A launch that starts the process is a cold start: it needs the extras too.
    if (Object.keys(allExtras).length && !(await this.isProcessAlive(packageId))) {
      await this.launchAfterStop(packageId, timeout, label, stack, allExtras)
      return
    }
    const startedAt = Date.now()
    await this.startLauncherActivity(packageId, label, stack)
    await this.waitForForeground(packageId, timeout, label, stack)
    this.emitSystem('launch', packageId, startedAt)
  }

  /**
   * Force-stops the app without clearing its data.
   * Use `resetApp()` instead if you also want to wipe storage.
   *
   * @example
   * await device.stopApp('com.nova.testapp')
   */
  async stopApp(packageId: string): Promise<void> {
    await this.forceStop(packageId)
    this.treeCache.invalidate()
  }

  /**
   * Launches a specific Activity by component name and waits for the UI to appear.
   *
   * @example
   * await device.launchActivity('com.example.app/.LoginActivity')
   */
  async launchActivity(component: string, { timeout = LAUNCH_TIMEOUT_MS }: { timeout?: number } = {}): Promise<void> {
    const stack = callerStack()
    const packageId = component.split('/')[0]!
    this.relaunching(packageId)
    this[HOLD_REQUESTS](false)
    const startedAt = Date.now()
    const out = await this.tunnel.shell('am', 'start', '-n', component)
    if (out.includes('Error')) throw userError(`launchActivity(${component}) failed: ${out.trim()}`, stack)
    await this.waitForForeground(packageId, timeout, `launchActivity(${component})`, stack)
    this.emitSystem('launch', component, startedAt)
  }

  /** The caller's extras plus those moblight adds to every cold launch. */
  private launchExtras(extras: Record<string, ExtraValue> = {}): Record<string, ExtraValue> {
    // Proxy mode reaches the app through the device's proxy, not a URL of its own.
    return this.apiEnabled && !this.proxySettings
      ? { [this.apiConfig.extra]: this.apiBaseUrl, ...extras }
      : { ...extras }
  }

  /** Marks `packageId` as an app under test and clears a crash/ANR recorded for the previous launch. */
  private relaunching(packageId: string): void {
    this.appPackages.add(packageId)
    this.waiter.clearAppFailure()
  }

  /** A package this session launched, or one with nodes on screen right now. */
  private isAppUnderTest(packageName: string): boolean {
    if (this.appPackages.has(packageName)) return true
    return this.treeCache.query({}).some((n) => n.package_name === packageName)
  }

  /**
   * Resolves once `packageId` owns the foreground window - or a permission
   * dialog is showing, since apps commonly request permissions on launch.
   * Until then the tree still shows whatever was on screen before (launcher,
   * previous app), so a non-empty tree is not enough.
   */
  private async startLauncherActivity(packageId: string, label: string, stack: string): Promise<void> {
    const out = await this.tunnel.shell('monkey', '-p', packageId, '-c', 'android.intent.category.LAUNCHER', '1')
    if (!out.includes('Events injected: 1')) throw userError(`${label} failed: ${out.trim()}`, stack)
  }

  /** Starts the launcher activity with `am start`, which - unlike `monkey` - can pass intent extras. */
  private async startWithExtras(
    packageId: string,
    extras: Record<string, ExtraValue>,
    label: string,
    stack: string
  ): Promise<void> {
    const resolved = await this.tunnel.shell(
      'cmd',
      'package',
      'resolve-activity',
      '--brief',
      '-a',
      'android.intent.action.MAIN',
      '-c',
      'android.intent.category.LAUNCHER',
      packageId
    )
    const component = parseResolvedActivity(resolved)
    if (!component) throw userError(`${label} failed: ${packageId} has no launcher activity - is it installed?`, stack)
    const out = await this.tunnel.shell('am', 'start', '-n', component, ...extraArgs(extras))
    if (/^Error|Exception/m.test(out)) throw userError(`${label} failed: ${out.trim()}`, stack)
  }

  /** Starts the app's launcher activity - with `extras`, through `am start` - and waits for it on screen. */
  private async launchAfterStop(
    packageId: string,
    timeout: number,
    label: string,
    stack: string,
    extras: Record<string, ExtraValue> = {}
  ): Promise<void> {
    const startedAt = Date.now()
    if (Object.keys(extras).length) await this.startWithExtras(packageId, extras, label, stack)
    else await this.startLauncherActivity(packageId, label, stack)
    await this.waitForForeground(packageId, timeout, label, stack)
    this.emitSystem('launch', packageId, startedAt)
  }

  /**
   * What to add to a launch timeout: a screen that is off (the app starts behind
   * the lock screen, invisible), an "isn't responding" dialog over it, or else
   * the window that is in front instead. The focus is read from `dumpsys window
   * displays`: the full dump starts with the windows of the last ANR, long gone.
   */
  private async launchTimeoutHint(): Promise<string> {
    const out = await this.tunnel
      .shellScript('dumpsys power | grep mWakefulness=; dumpsys window displays | grep -m1 mCurrentFocus=; true')
      .catch(() => '')
    const state = parseWakefulness(out)
    if (state && state !== 'Awake') {
      return (
        `\n\n  The device's screen is off (${state}), so the app started behind the lock screen.` +
        `\n  Wake it first (device.unlock()), or keep it on while charging: adb shell svc power stayon true`
      )
    }
    if (isAnrDialogPresent({ nodes: this.treeCache.query({}) })) {
      return (
        `\n\n  An "isn't responding" dialog covers the screen, and Android hides the windows behind it.` +
        `\n  Dismiss such dialogs as they appear:  device.on('anr', (dialog) => dialog.close())`
      )
    }
    const front = describeFrontWindow(this.treeCache.query({}))
    const focus = /mCurrentFocus=(.*)/.exec(out)?.[1]?.trim()
    const lines = [front && `In front instead: ${front}`, focus && focus !== 'null' && `Focused window: ${focus}`]
    return lines
      .filter(Boolean)
      .map((l) => `\n\n  ${l}`)
      .join('')
  }

  /**
   * Shows the system permission dialogs in English for this session (Android 13+,
   * per-app language of the permission controller), so `PermissionDialog` finds
   * its buttons by their English labels and dialogs read the same on every
   * device. Put back on disconnect.
   */
  private async permissionDialogsInEnglish(): Promise<void> {
    if (this.info.sdkInt < 33) return
    const pkg = parseResolvedActivity(
      await this.tunnel
        .shell('cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.content.pm.action.REQUEST_PERMISSIONS')
        .catch(() => '')
    )?.split('/')[0]
    if (!pkg) return
    const previous = parseAppLocales(await this.tunnel.shell('cmd', 'locale', 'get-app-locales', pkg).catch(() => ''))
    if (previous === null || previous.startsWith('en')) return
    await this.tunnel.shell('cmd', 'locale', 'set-app-locales', pkg, '--locales', 'en-US')
    this.permissionLocale = { packageName: pkg, previous }
  }

  /**
   * `pm clear`. On Android 14+ clearing an app that still has a task removes the
   * task at once but kills its process only when the removal's destroy timeout
   * fires, ~1 s later - and that kill takes a process launched in between with
   * it. So the clear returns once the system logs that timeout.
   */
  private async clearData(packageId: string): Promise<void> {
    const hasTask = this.info.sdkInt >= 34 && (await this.tunnel.shell('am', 'stack', 'list')).includes(`${packageId}/`)
    if (!hasTask) {
      await this.tunnel.shell('pm', 'clear', packageId)
      return
    }
    const removed = `Destroy timeout of remove-task.*A=[0-9]+:${packageId.replace(/\./g, '\\.')}}`
    await this.tunnel.shellScript(
      `t="$(date '+%m-%d %H:%M:%S.%3N')"; pm clear ${packageId} >/dev/null; ` +
        `timeout ${REMOVE_TASK_WAIT_S} logcat -T "$t" -m 1 -s ActivityTaskManager:I -e '${removed}' >/dev/null; true`
    )
  }

  private async forceStop(packageId: string): Promise<void> {
    const windows = this.treeCache
      .query({})
      .filter((n) => n.package_name === packageId && n.window_id != null)
      .map((n) => n.window_id!)
    this.stoppedWindows.set(packageId, new Set(windows))
    await this.tunnel.shell('am', 'force-stop', packageId)
  }

  /** True while `packageId` has a running process. `pidof` exits 1 when it has none - the usual case after a stop. */
  private async isProcessAlive(packageId: string): Promise<boolean> {
    try {
      return (await this.tunnel.shell('pidof', packageId)).trim() !== ''
    } catch (err) {
      if ((err as { code?: unknown }).code === 1) return false
      throw err
    }
  }

  /**
   * Waits until the app is on screen - or a permission dialog, which apps
   * commonly show at launch. Android's "built for an older version of Android"
   * warning is closed on the way: it is not part of the app.
   */
  private async waitForForeground(packageId: string, timeout: number, label: string, stack: string): Promise<void> {
    this.treeCache.invalidate()
    const stale = this.stoppedWindows.get(packageId)
    const deadline = Date.now() + timeout
    const waitLabel = `${label} - waiting for the app to reach the foreground`
    try {
      for (;;) {
        await this.waiter.waitUntil(
          (tree) =>
            tree.nodes.some((n) => n.package_name === packageId && !stale?.has(n.window_id ?? -1)) ||
            isPermissionDialogPresent(tree) ||
            oldSdkWarningButton(tree.nodes) !== null,
          Math.max(0, deadline - Date.now()),
          waitLabel,
          stack
        )
        const ok = oldSdkWarningButton(this.treeCache.query({}))
        if (!ok) break
        const startedAt = Date.now()
        await this.grpc.tap({ x: (ok.bounds.left + ok.bounds.right) / 2, y: (ok.bounds.top + ok.bounds.bottom) / 2 })
        await this.waiter.waitUntil(
          (tree) => oldSdkWarningButton(tree.nodes) === null,
          Math.max(0, deadline - Date.now()),
          waitLabel,
          stack
        )
        this.emitSystem('dismissDialog', '"built for an older version of Android"', startedAt)
      }
      this.stoppedWindows.delete(packageId)
    } catch (err) {
      if (!(err instanceof Error) || !err.message.startsWith('Timed out after')) throw err
      throw userError(
        `Timed out after ${timeout}ms\n\n  ${label} - waiting for the app to reach the foreground${await this.launchTimeoutHint()}`,
        stack
      )
    }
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
    if (this._currentLabel === to) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
      const onNav = (event: NavigationEvent) => {
        if (event.toLabel !== to) return
        clearTimeout(timer)
        this.publicEmitter.off('navigation', onNav)
        resolve()
      }
      const timer = setTimeout(() => {
        this.publicEmitter.off('navigation', onNav)
        reject(new Error(`Timed out after ${timeout}ms waiting for navigation to "${to}"`))
      }, timeout)
      this.publicEmitter.on('navigation', onNav)
    })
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
    while ((await this.grpc.getKeyboard()).visible !== visible) {
      if (Date.now() >= deadline) {
        throw userError(`waitForKeyboard(): keyboard still ${visible ? 'hidden' : 'shown'} after ${timeout}ms`, stack)
      }
      await this.waiter.nextChange(KEYBOARD_POLL_MS)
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
    if (this.permissionLocale) {
      const { packageName, previous } = this.permissionLocale
      await this.tunnel.shell('cmd', 'locale', 'set-app-locales', packageName, '--locales', previous).catch(() => {})
    }
    this.diagnosticsStream?.stop()
    this.events.stop()
    this.grpc.close()
    if (this.mock) {
      await this.mock.close()
      await this.tunnel.adb('reverse', '--remove', `tcp:${this.apiConfig.devicePort}`).catch(() => {})
    }
    await this.tunnel.close()
  }

  /**
   * Subscribe to daemon or synthetic device events.
   *
   * `NODE_APPEARED` / `NODE_DISAPPEARED` fire for every event whose diffs add /
   * remove a node, whatever its `type` - one screen change can fire both.
   *
   * @example
   * device.on('NODE_APPEARED', event => console.log(event.diffs))
   * device.on('permission', dialog => dialog.allow())
   */
  on<K extends keyof DeviceEventMap>(type: K, handler: DeviceEventMap[K]): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    this.publicEmitter.on(type, handler as any)
  }

  /** Remove a listener registered with `on()`. */
  off<K extends keyof DeviceEventMap>(type: K, handler: DeviceEventMap[K]): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    this.publicEmitter.off(type, handler as any)
  }

  /**
   * Waits for an event to fire and returns its value. Create the promise before
   * the action that triggers the event to avoid a race condition. Times out
   * after 5 s (MOBLIGHT_ACTION_TIMEOUT) unless `timeout` is given.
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
    const { predicate, timeout = DEFAULT_TIMEOUT } =
      typeof optionsOrPredicate === 'function'
        ? { predicate: optionsOrPredicate, timeout: DEFAULT_TIMEOUT }
        : (optionsOrPredicate ?? {})

    const stack = callerStack()

    return new Promise<Parameters<DeviceEventMap[K]>[0]>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.publicEmitter.off(event as string, handler)
        reject(userError(`waitForEvent('${String(event)}') timed out after ${timeout}ms`, stack))
      }, timeout)

      const handler = async (value: Parameters<DeviceEventMap[K]>[0]) => {
        try {
          if (!predicate || (await predicate(value))) {
            clearTimeout(timer)
            this.publicEmitter.off(event as string, handler)
            resolve(value)
          }
        } catch (err) {
          clearTimeout(timer)
          this.publicEmitter.off(event as string, handler)
          reject(err)
        }
      }

      this.publicEmitter.on(event as string, handler)
    })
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
    const stack = callerStack()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.publicEmitter.off('permission', handler)
        const what = permission ? `'${permission}' permission` : 'permission dialog'
        reject(userError(`waitForPermission: no ${what} appeared within ${timeout}ms`, stack))
      }, timeout)
      const handler = (dialog: PermissionDialog) => {
        if (permission && dialog.permission !== permission) return
        clearTimeout(timer)
        this.publicEmitter.off('permission', handler)
        resolve(dialog)
      }
      this.publicEmitter.on('permission', handler)
    })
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
    const stack = callerStack()
    if (!permissionExists(permission, this.info.sdkInt)) return
    const out = await this.tunnel.shell('pm', 'grant', packageId, permission)
    if (out.trim()) throw userError(`grantPermission(${packageId}, ${permission}) failed: ${out.trim()}`, stack)
  }

  /**
   * Revokes a runtime permission from an app.
   *
   * @example
   * await device.revokePermission('com.example.app', 'android.permission.CAMERA')
   */
  async revokePermission(packageId: string, permission: string): Promise<void> {
    const stack = callerStack()
    if (!permissionExists(permission, this.info.sdkInt)) {
      const minSdk = permissionMinSdk(permission)
      throw unsupported(
        `revokePermission(${packageId}, ${permission}): the permission was added in API ${minSdk}; ` +
          `on API ${this.info.sdkInt} what it guards is always allowed, so it cannot be revoked.\n` +
          `  Skip this test there:  if (device.info.sdkInt < ${minSdk}) skip()`,
        stack
      )
    }
    const out = await this.tunnel.shell('pm', 'revoke', packageId, permission)
    if (out.trim()) throw userError(`revokePermission(${packageId}, ${permission}) failed: ${out.trim()}`, stack)
  }
}

/** True when a node of the notification shade (System UI) is in the tree. */
function hasSystemUi(nodes: AccessibilityNode[]): boolean {
  return nodes.some((n) => n.package_name === SYSTEM_UI || hasSystemUi(n.children))
}

/** The APK file name(s), for messages and the trace. */
function apkLabel(apk: string | string[]): string {
  return (Array.isArray(apk) ? apk : [apk]).map((f) => path.basename(f)).join(' + ')
}

/** Host names compare case-insensitively. */
function lower(hosts: string[] = []): string[] {
  return hosts.map((h) => h.toLowerCase())
}
