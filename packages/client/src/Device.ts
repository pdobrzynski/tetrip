import { envNumber } from './utils/env.js'

const DEFAULT_TIMEOUT = envNumber('MOBLIGHT_ACTION_TIMEOUT', 5000)

import { EventEmitter } from 'events'
import { AdbTunnel } from './transport/AdbTunnel.js'
import { GrpcClient } from './transport/GrpcClient.js'
import { handshake } from './transport/handshake.js'
import { tokenFor } from './transport/token.js'
import { EventStream, UIEvent, describeStreamFailure, eventTypes } from './session/EventStream.js'
import {
  PermissionDialog,
  AndroidPermission,
  detectPermissionDialog,
  isPermissionDialogPresent,
} from './session/PermissionDialog.js'
import { AnrDialog, detectAnrDialog, isAnrDialogPresent } from './session/AnrDialog.js'
import type { AppFailure } from './session/AppFailure.js'
import { StateDetector, AccessibilityTree } from './state/StateDetector.js'
import { TreeCache } from './state/TreeCache.js'
import { Waiter } from './state/Waiter.js'
import { Locator, LocatorQuery, BoundsQuery, ActionEvent, callerStack } from './Locator.js'
import { userError } from './utils/userError.js'
import { BatchBuilder } from './BatchBuilder.js'
import { Diagnostics } from './diag/Diagnostics.js'
import { DiagnosticsStreamConsumer } from './diag/DiagnosticsStream.js'
import { CAPTURE_SCREEN, RECORD_ACTION } from './internal.js'

export type NavigationEvent = { from: string; to: string; fromLabel: string; toLabel: string }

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

/** Longest wait for a force-stopped app's task to be removed before launching it again. */
const TASK_REMOVAL_WAIT_MS = 2_000

/** How often a launch checks that the app's process is still alive while waiting for it. */
const LAUNCH_CHECK_MS = 500

/** Time a launched app gets to start its process before a missing one counts as dead. */
const PROCESS_START_GRACE_MS = 2_000

/** Relaunches after the app's process died before it reached the foreground. */
const MAX_RELAUNCHES = 2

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
  /** Packages started through launchApp / resetApp / launchActivity. */
  private readonly appPackages = new Set<string>()

  /** @internal - diagnostics stream consumer; null when MOBLIGHT_DIAG is off. */
  private diagnosticsStream: DiagnosticsStreamConsumer | null = null

  private readonly emitAction = (e: ActionEvent) => this.publicEmitter.emit('action', e)

  /** @internal - used by `expect(...)` to emit synthesized assertion events into the trace. */
  readonly [RECORD_ACTION] = (e: ActionEvent): void => {
    this.emitAction(e)
  }

  private constructor(
    private readonly grpc: GrpcClient,
    private readonly events: EventStream,
    private readonly tunnel: AdbTunnel
  ) {
    this.treeCache = new TreeCache(grpc)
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
    const tunnel = await AdbTunnel.open(serial, port)
    const grpc = new GrpcClient(`localhost:${port}`, await tokenFor(port, serial))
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
      await AdbTunnel.open(serial, port)
      await grpc.waitReady(RECONNECT_READY_MS)
      await handshake(grpc)
    })
    const device = new Device(grpc, events, tunnel)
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
      timeout = LAUNCH_TIMEOUT_MS,
    }: { clearData?: boolean; permissions?: string[]; launch?: boolean; timeout?: number } = {}
  ): Promise<void> {
    const stack = callerStack()
    this.relaunching(packageId)
    await this.tunnel.shell('am', 'force-stop', packageId)
    if (clearData) {
      await this.tunnel.shell('pm', 'clear', packageId)
    }
    for (const permission of permissions) {
      const out = await this.tunnel.shell('pm', 'grant', packageId, permission)
      if (out.trim()) throw userError(`resetApp(${packageId}): granting ${permission} failed: ${out.trim()}`, stack)
    }
    if (!launch) return
    await this.launchAfterStop(packageId, timeout, `resetApp(${packageId})`, stack)
  }

  /**
   * Launches an app by package ID via the MAIN/LAUNCHER intent.
   * No need to know the specific Activity name.
   *
   * Pass `restart: true` to force-stop the app first (cold start without clearing data).
   *
   * @example
   * await device.launchApp('com.nova.testapp')
   * await device.launchApp('com.nova.testapp', { restart: true })
   */
  async launchApp(
    packageId: string,
    { restart = false, timeout = LAUNCH_TIMEOUT_MS }: { restart?: boolean; timeout?: number } = {}
  ): Promise<void> {
    const stack = callerStack()
    this.relaunching(packageId)
    if (restart) {
      await this.tunnel.shell('am', 'force-stop', packageId)
      await this.launchAfterStop(packageId, timeout, `launchApp(${packageId})`, stack)
      return
    }
    await this.startLauncherActivity(packageId, `launchApp(${packageId})`, stack)
    await this.waitForForeground(packageId, timeout, `launchApp(${packageId})`, stack)
  }

  /**
   * Force-stops the app without clearing its data.
   * Use `resetApp()` instead if you also want to wipe storage.
   *
   * @example
   * await device.stopApp('com.nova.testapp')
   */
  async stopApp(packageId: string): Promise<void> {
    await this.tunnel.shell('am', 'force-stop', packageId)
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
    const out = await this.tunnel.shell('am', 'start', '-n', component)
    if (out.includes('Error')) throw userError(`launchActivity(${component}) failed: ${out.trim()}`, stack)
    await this.waitForForeground(packageId, timeout, `launchActivity(${component})`, stack)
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

  /**
   * Launches the app right after a force-stop and waits for it on screen.
   *
   * The force-stop removes the app's task asynchronously. A launch that lands
   * in that task while it is still being removed gets its process killed a few
   * hundred ms later, and the app never shows up. So: wait (briefly) for the
   * old task to go, and relaunch if the process dies before the app appears.
   */
  private async launchAfterStop(packageId: string, timeout: number, label: string, stack: string): Promise<void> {
    const deadline = Date.now() + timeout
    await this.waitForTaskRemoved(packageId, Math.min(TASK_REMOVAL_WAIT_MS, timeout))
    for (let launch = 1; ; launch++) {
      await this.startLauncherActivity(packageId, label, stack)
      const launchedAt = Date.now()
      let sawProcess = false
      for (;;) {
        const remaining = deadline - Date.now()
        try {
          await this.waitForForeground(packageId, Math.max(1, Math.min(LAUNCH_CHECK_MS, remaining)), label, stack)
          return
        } catch (err) {
          const timedOut = err instanceof Error && err.message.startsWith('Timed out after')
          if (!timedOut) throw err
          if (Date.now() >= deadline) {
            throw userError(
              `Timed out after ${timeout}ms\n\n  ${label} - waiting for the app to reach the foreground`,
              stack
            )
          }
        }
        const alive = await this.isProcessAlive(packageId)
        sawProcess ||= alive
        // A process that never started is only "dead" once it had time to start.
        if (!alive && (sawProcess || Date.now() - launchedAt > PROCESS_START_GRACE_MS)) break
      }
      if (launch > MAX_RELAUNCHES) {
        throw userError(`${label} - the app's process died before it reached the foreground, ${launch} times`, stack)
      }
    }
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

  /** Waits until no activity of `packageId` is left in the activity manager, at most `maxMs`. */
  private async waitForTaskRemoved(packageId: string, maxMs: number): Promise<void> {
    const until = Date.now() + maxMs
    while (Date.now() < until) {
      const activities = await this.tunnel.shell('dumpsys', 'activity', 'activities')
      if (!activities.includes(`${packageId}/`)) return
      await new Promise((r) => setTimeout(r, 100))
    }
  }

  private waitForForeground(packageId: string, timeout: number, label: string, stack: string): Promise<void> {
    this.treeCache.invalidate()
    return this.waiter.waitUntil(
      (tree) => tree.nodes.some((n) => n.package_name === packageId) || isPermissionDialogPresent(tree),
      timeout,
      `${label} - waiting for the app to reach the foreground`,
      stack
    )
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
    if (await this.isKeyboardVisible()) {
      await this.grpc.hideKeyboard()
      await this.idle(100, 1000)
    }
    return this[CAPTURE_SCREEN](deadlineMs)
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
    this.diagnosticsStream?.stop()
    this.events.stop()
    this.grpc.close()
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
   *
   * @example
   * await device.grantPermission('com.example.app', 'android.permission.CAMERA')
   */
  async grantPermission(packageId: string, permission: string): Promise<void> {
    const stack = callerStack()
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
    const out = await this.tunnel.shell('pm', 'revoke', packageId, permission)
    if (out.trim()) throw userError(`revokePermission(${packageId}, ${permission}) failed: ${out.trim()}`, stack)
  }
}
