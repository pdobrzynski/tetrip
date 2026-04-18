import { EventEmitter } from 'events'
import { AdbTunnel } from './transport/AdbTunnel'
import { GrpcClient } from './transport/GrpcClient'
import { EventStream, UIEvent } from './session/EventStream'
import { PermissionDialog, AndroidPermission, detectPermissionDialog } from './session/PermissionDialog'
import { StateGraph } from './state/StateGraph'
import { StateDetector, AccessibilityTree, AccessibilityNode } from './state/StateDetector'
import { TreeCache } from './state/TreeCache'
import { Waiter } from './state/Waiter'
import { Locator, LocatorQuery, BoundsQuery, ActionEvent, callerStack } from './Locator'
import { BatchBuilder } from './BatchBuilder'

/** Maps each subscribable event name to the argument its handler receives. */
export type NavigationEvent = { from: string; to: string }

type DeviceEventMap = {
  [K in UIEvent['type']]: (event: UIEvent) => void
} & {
  '*':        (event: UIEvent) => void
  permission: (dialog: PermissionDialog) => void
  action:     (event: ActionEvent) => void
  navigation: (event: NavigationEvent) => void
}

export type DeviceEventType = keyof DeviceEventMap

/**
 * Named hardware keys accepted by device.pressKey().
 * Maps to Android KeyEvent keycodes on the daemon side.
 */
export type KeyCode =
  | 'back'         | 'home'         | 'enter'
  | 'delete'       | 'tab'          | 'space'
  | 'escape'       | 'menu'
  | 'volume_up'    | 'volume_down'  | 'power'
  | 'dpad_up'      | 'dpad_down'    | 'dpad_left' | 'dpad_right' | 'dpad_center'

/**
 * Android widget class names, abstracted into Playwright-style role names.
 * Used with device.getByRole().
 */
export type Role =
  | 'button'       // android.widget.Button / Compose Button
  | 'textbox'      // android.widget.EditText / Compose TextField
  | 'checkbox'     // android.widget.CheckBox / Compose Checkbox
  | 'radio'        // android.widget.RadioButton / Compose RadioButton
  | 'switch'       // android.widget.Switch / Compose Switch
  | 'slider'       // android.widget.SeekBar / Compose Slider
  | 'img'          // android.widget.ImageView / Compose Image

const ROLE_CLASS: Record<Role, string> = {
  button:   'Button',
  textbox:  'EditText',
  checkbox: 'CheckBox',
  radio:    'RadioButton',
  switch:   'Switch',
  slider:   'SeekBar',
  img:      'ImageView',
}

export class Device {
  private readonly treeCache: TreeCache
  private readonly waiter: Waiter
  private readonly detector = new StateDetector()
  private readonly publicEmitter = new EventEmitter()
  readonly graph = new StateGraph()

  private readonly emitAction = (e: ActionEvent) => this.publicEmitter.emit('action', e)

  private constructor(
    private readonly grpc: GrpcClient,
    private readonly events: EventStream,
    private readonly tunnel: AdbTunnel
  ) {
    this.treeCache = new TreeCache(grpc)
    this.waiter = new Waiter(events, this.treeCache)
    events.on('event', async (event: UIEvent) => {
      // Apply diff directly to the local snapshot when the daemon provides one,
      // avoiding a getTree() RPC for every accessibility event.
      if (event.diffs?.length > 0) {
        this.treeCache.applyDiffs(event.diffs)
      } else {
        this.treeCache.invalidate()
      }
      // Forward to public listeners after the cache is updated.
      this.publicEmitter.emit(event.type, event)
      this.publicEmitter.emit('*', event)
      const permDialog = detectPermissionDialog(event.diffs ?? [], this.grpc, this.treeCache, event)
      if (permDialog) this.publicEmitter.emit('permission', permDialog)
      const tree = await this.treeCache.get()
      const hash = this.detector.hash(tree)
      const from = this.graph.currentHash
      const isNew = this.graph.record(hash)
      if (isNew && from !== null) {
        this.publicEmitter.emit('navigation', { from, to: hash })
      }
    })
  }

  static async connect(
    serial?: string,
    { timeout, daemon, port }: { timeout?: number; daemon?: { timeout?: number; port?: number }; port?: number } = {}
  ): Promise<Device> {
    const connectTimeout = daemon?.timeout ?? timeout ?? 15_000
    const grpcPort = port ?? daemon?.port ?? 7777

    const tunnel = await AdbTunnel.open(serial, grpcPort)
    const grpc = new GrpcClient(`localhost:${grpcPort}`)
    try {
      await grpc.waitReady(connectTimeout)
    } catch {
      throw new Error(
        `Could not connect to the moblight daemon on localhost:${grpcPort} within ${connectTimeout}ms.\n` +
        `Make sure you ran: moblight connect`
      )
    }
    const events = new EventStream(grpc)
    const device = new Device(grpc, events, tunnel)
    events.start()
    return device
  }

  async waitFor(predicate: (tree: AccessibilityTree) => boolean, timeout = 5000): Promise<void> {
    const stack = callerStack()
    return this.waiter.waitUntil(predicate, timeout, undefined, stack)
  }

  /** Low-level locator — compose any combination of query fields. */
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
  getByDescription(contentDesc: string): Locator {
    return new Locator({ contentDesc }, this.waiter, this.treeCache, this.grpc, undefined, this.emitAction)
  }

  /**
   * Find by screen bounds — last resort when no semantic identifier exists.
   * Copy exact values from the debug-tree output, or add tolerance for fuzzy matching.
   *
   * @example
   * device.getByBounds({ left: 32, top: 540, right: 443, bottom: 596 })
   * device.getByBounds({ left: 32, top: 540, right: 443, bottom: 596, tolerance: 8 })
   */
  getByBounds(bounds: BoundsQuery): Locator {
    return new Locator({ bounds }, this.waiter, this.treeCache, this.grpc, undefined, this.emitAction)
  }

  /**
   * Find by widget role (button, textbox, checkbox, …).
   * Pass `{ name }` to narrow by accessible name (text or contentDescription).
   *
   * @example
   * device.getByRole('button', { name: 'Log in' })
   * device.getByRole('textbox')          // first text input on screen
   * device.getByRole('checkbox', { name: 'Alpha checkbox, unchecked' })
   */
  getByRole(role: Role, options?: { name?: string }): Locator {
    return new Locator(
      { className: ROLE_CLASS[role], name: options?.name },
      this.waiter,
      this.treeCache,
      this.grpc,
      undefined,
      this.emitAction,
    )
  }

  /**
   * Returns a BatchBuilder for queuing multiple actions into a single round-trip.
   *
   * @example
   * await device.batch()
   *   .tap(device.getById('input_email'))
   *   .typeText('user@example.com')
   *   .tap(device.getById('input_password'))
   *   .typeText('secret')
   *   .tap(device.getById('btn_login'))
   *   .waitVisible(device.getById('dashboard'))
   *   .run()
   */
  batch(): BatchBuilder {
    return new BatchBuilder(this.treeCache, this.waiter, this.grpc, this.emitAction)
  }

  async goBack(): Promise<void> {
    this.emitAction({ action: 'goBack' })
    await this.grpc.goBack()
  }

  /**
   * Resets the app under test by clearing its data and relaunching it.
   * Equivalent to "Clear storage" in Android Settings → Apps.
   *
   * Stops the app, wipes all data/cache (`pm clear`), relaunches via the
   * LAUNCHER intent, then waits for the daemon to accept connections again
   * before resolving — so the next action can proceed immediately.
   *
   * Pass `clearData: false` to restart without wiping storage (useful when
   * you only want a clean process, not a clean data state).
   *
   * @example
   * afterEach(async () => {
   *   await device.resetApp('com.nova.testapp')
   * })
   *
   * @example
   * await device.resetApp('com.nova.testapp', { clearData: false, timeout: 15_000 })
   */
  async resetApp(
    packageId: string,
    { clearData = true, timeout = 10_000 }: { clearData?: boolean; timeout?: number } = {}
  ): Promise<void> {
    await this.tunnel.shell(`am force-stop ${packageId}`)
    if (clearData) {
      await this.tunnel.shell(`pm clear ${packageId}`)
    }
    await this.tunnel.shell(`monkey -p ${packageId} -c android.intent.category.LAUNCHER 1`)
    this.treeCache.invalidate()
    await this.grpc.waitReady(timeout)
  }

  /**
   * Injects a hardware key event by name.                                                                                                                                         
   * Use for keys that have no semantic locator equivalent — IME "Done", volume,                                                                                                   
   * navigation keys, or dismissing dialogs with Escape.                                                                                                                           
   *                                                                                                                                                                               
   * @example                                                                                                                                                                      
   * await device.pressKey('enter')        // confirm IME / submit form                                                                                                            
   * await device.pressKey('volume_up')    // test media-volume UI                                                                                                                 
   * await device.pressKey('dpad_right')   // navigate focusable carousel                                                                                                          
   */                                                                                                                                                                              
  async pressKey(key: KeyCode): Promise<void> {                                                                                                                                    
    await this.grpc.pressKey({ key })                                                                                                                                              
  }

  /**
   * Waits until a named screen becomes visible.
   * Matches the `screen_<name>` testTag convention used in this project.
   *
   * @example
   * await loginBtn.tap()
   * await device.waitForNavigation({ to: 'dashboard' })
   * await device.waitForNavigation({ to: 'forms', timeout: 10_000 })
   */
  async waitForNavigation({ to, timeout = 5000 }: { to: string; timeout?: number }): Promise<void> {
    return new Locator({ resourceId: `${to}` }, this.waiter, this.treeCache, this.grpc)
      .waitFor({ state: 'visible', timeout })
  }

  /**
   * Returns true if the soft keyboard is currently shown.
   * Derived from the accessibility tree — any editable node with input focus
   * indicates the keyboard is up. No extra RPC; uses a single getTree call.
   */
  async isKeyboardVisible(): Promise<boolean> {
    const tree: AccessibilityTree = await this.grpc.getTree()
    return tree.nodes.some((n: AccessibilityNode) => n.focused && n.editable)
  }

  /** Dismisses the soft keyboard if it is currently shown. Safe to call when it is not. */
  async hideKeyboard(): Promise<void> {
    await this.grpc.hideKeyboard()
  }

  /**
   * Takes a JPEG screenshot.
   * Automatically hides the soft keyboard first so it never obscures the UI
   * in failure screenshots or visual assertions.
   */
  async screenshot(): Promise<Buffer> {
    if (await this.isKeyboardVisible()) await this.grpc.hideKeyboard()
    const result = await this.grpc.screenshot()
    return Buffer.from(result.jpeg)
  }

  /**
   * Waits until the UI event stream has been quiet for `quietMs` (default 300ms).
   * Use this instead of a fixed sleep when you need to wait for animations or
   * async state changes to settle before making assertions.
   *
   * @example
   * await device.tap(someButton)
   * await device.idle()          // wait for transition animation to finish
   * await expect(screen).toBeVisible()
   */
  /**
   * Resolves once the UI has been quiet for 100 ms after a scroll operation.
   * Use this after `locator.scroll()` or a swipe-based scroll to let the animation
   * settle before making assertions.
   *
   * @example
   * await device.getById('list_items').scroll({ direction: 'down' })
   * await device.waitForScrollIdle()
   * await expect(device.getByText('Item 20')).toBeVisible()
   */
  async waitForScrollIdle(timeout = 3000): Promise<void> {
    return this.idle(100, timeout)
  }

  async idle(quietMs = 300, timeout = 5000): Promise<void> {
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
      settle()  // start the first quiet window immediately
    })
  }

  async disconnect(): Promise<void> {
    this.events.stop()
    this.grpc.close()
    await this.tunnel.close()
  }

  /**
   * Subscribe to events from the daemon or synthetic device events.
   *
   * Raw stream events — handler receives a `UIEvent`:
   * @example
   * device.on('NODE_APPEARED', event => console.log(event.diffs))
   * device.on('*', event => log(event))  // full UI timeline (tracing)
   *
   * Synthetic events — handler receives a typed handle:
   * @example
   * device.on('permission', dialog => dialog.allow())
   */
  on<K extends keyof DeviceEventMap>(type: K, handler: DeviceEventMap[K]): void {
    this.publicEmitter.on(type, handler as any)
  }

  /** Remove a listener registered with `device.on()`. */
  off<K extends keyof DeviceEventMap>(type: K, handler: DeviceEventMap[K]): void {
    this.publicEmitter.off(type, handler as any)
  }

  /**
   * Waits for an event to fire and returns its value. The promise should be
   * created *before* the action that triggers the event to avoid a race condition.
   *
   * Accepts an optional predicate to skip non-matching events, and an optional
   * timeout (default 30 000 ms).
   *
   * @example
   * // Wait for any FRAME_STABLE after a tap:
   * const stablePromise = device.waitForEvent('FRAME_STABLE')
   * await device.getById('btn_submit').tap()
   * await stablePromise
   *
   * @example
   * // Wait for a NODE_APPEARED that contains a specific node key:
   * const eventPromise = device.waitForEvent('NODE_APPEARED', e =>
   *   e.diffs.some(d => d.key.includes('dashboard'))
   * )
   * await device.getById('btn_login').tap()
   * const event = await eventPromise
   *
   * @example
   * // With timeout override:
   * const eventPromise = device.waitForEvent('navigation', { timeout: 10_000 })
   * await device.getById('btn_start').tap()
   * const nav = await eventPromise
   */
  waitForEvent<K extends keyof DeviceEventMap>(
    event: K,
    optionsOrPredicate?:
      | ((value: Parameters<DeviceEventMap[K]>[0]) => boolean | Promise<boolean>)
      | { predicate?: (value: Parameters<DeviceEventMap[K]>[0]) => boolean | Promise<boolean>; timeout?: number },
  ): Promise<Parameters<DeviceEventMap[K]>[0]> {
    const { predicate, timeout = 30_000 } =
      typeof optionsOrPredicate === 'function'
        ? { predicate: optionsOrPredicate, timeout: 30_000 }
        : (optionsOrPredicate ?? {})

    return new Promise<Parameters<DeviceEventMap[K]>[0]>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.publicEmitter.off(event as string, handler)
        reject(new Error(`waitForEvent('${String(event)}') timed out after ${timeout}ms`))
      }, timeout)

      const handler = async (value: Parameters<DeviceEventMap[K]>[0]) => {
        try {
          if (!predicate || await predicate(value)) {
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
   * Resolves the next time a permission dialog appears, returning a handle to
   * accept or deny it. Analogous to Playwright's `page.waitForEvent('filechooser')`.
   *
   * Pass a permission name to wait for a specific dialog and ignore others.
   * Permission detection is keyword-based (English only) — omit the filter on
   * non-English devices and inspect `dialog.permission` yourself.
   *
   * @example
   * // Any permission dialog:
   * const dialog = await device.waitForPermission()
   * await dialog.allow()
   *
   * // Specific permission, paired with the triggering action:
   * const [dialog] = await Promise.all([
   *   device.waitForPermission('camera'),
   *   device.getById('btn_open_camera').tap(),
   * ])
   * await dialog.allowWhileUsing()
   */
  waitForPermission(permission?: AndroidPermission, timeout = 10_000): Promise<PermissionDialog> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.publicEmitter.off('permission', handler)
        const what = permission ? `'${permission}' permission` : 'permission dialog'
        reject(new Error(`waitForPermission: no ${what} appeared within ${timeout}ms`))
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
}
