import { AdbTunnel } from './transport/AdbTunnel'
import { GrpcClient } from './transport/GrpcClient'
import { EventStream, UIEvent } from './session/EventStream'
import { StateGraph } from './state/StateGraph'
import { StateDetector, AccessibilityTree, AccessibilityNode } from './state/StateDetector'
import { TreeCache } from './state/TreeCache'
import { Waiter } from './state/Waiter'
import { Locator, LocatorQuery, BoundsQuery } from './Locator'
import { BatchBuilder } from './BatchBuilder'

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
  readonly graph = new StateGraph()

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
      const tree = await this.treeCache.get()
      this.graph.record(this.detector.hash(tree))
    })
  }

  static async connect(
    serial?: string,
    { timeout, daemon }: { timeout?: number; daemon?: { timeout?: number } } = {}
  ): Promise<Device> {
    const connectTimeout = daemon?.timeout ?? timeout ?? 15_000

    const tunnel = await AdbTunnel.open(serial)
    const grpc = new GrpcClient('localhost:7777')
    try {
      await grpc.waitReady(connectTimeout)
    } catch {
      throw new Error(
        `Could not connect to the moblight daemon on localhost:7777 within ${connectTimeout}ms.\n` +
        `Make sure you ran: moblight connect`
      )
    }
    const events = new EventStream(grpc)
    const device = new Device(grpc, events, tunnel)
    events.start()
    return device
  }

  async waitFor(predicate: (tree: AccessibilityTree) => boolean, timeout = 5000): Promise<void> {
    return this.waiter.waitUntil(predicate, timeout)
  }

  /** Low-level locator — compose any combination of query fields. */
  locator(query: LocatorQuery): Locator {
    return new Locator(query, this.waiter, this.treeCache, this.grpc)
  }

  /** Find by Compose testTag / Android resource ID (suffix match). */
  getById(resourceId: string): Locator {
    return new Locator({ resourceId }, this.waiter, this.treeCache, this.grpc)
  }

  /** Find by visible text label. */
  getByText(text: string): Locator {
    return new Locator({ text }, this.waiter, this.treeCache, this.grpc)
  }

  /** Find by accessibility contentDescription. */
  getByDescription(contentDesc: string): Locator {
    return new Locator({ contentDesc }, this.waiter, this.treeCache, this.grpc)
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
    return new Locator({ bounds }, this.waiter, this.treeCache, this.grpc)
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
      this.grpc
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
    return new BatchBuilder(this.treeCache, this.grpc)
  }

  async goBack(): Promise<void> {
    await this.grpc.goBack()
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
  async idle(quietMs = 300, timeout = 5000): Promise<void> {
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
          reject(new Error(`device.idle() timed out after ${timeout}ms`))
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
}
