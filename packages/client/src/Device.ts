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

  static async connect(serial?: string, { timeout = 15_000 }: { timeout?: number } = {}): Promise<Device> {
    const tunnel = await AdbTunnel.open(serial)
    const grpc = new GrpcClient('localhost:7777')
    try {
      await grpc.waitReady(timeout)
    } catch {
      throw new Error(
        `Could not connect to the moblight daemon on localhost:7777 within ${timeout}ms.\n` +
        `Make sure you ran: moblight connect`
      )
    }
    const events = new EventStream(grpc)
    const device = new Device(grpc, events, tunnel)
    events.start()
    return device
  }

  async tap(x: number, y: number): Promise<void> {
    await this.grpc.tap({ x, y })
  }

  async tapElement(resourceId: string): Promise<void> {
    const tree: AccessibilityTree = await this.grpc.getTree()
    const node = findById(tree.nodes, resourceId)
    if (!node) throw new Error(`Element not found: ${resourceId}`)
    const cx = (node.bounds.left + node.bounds.right) / 2
    const cy = (node.bounds.top + node.bounds.bottom) / 2
    await this.tap(cx, cy)
  }

  async tapByText(text: string): Promise<void> {
    const tree: AccessibilityTree = await this.grpc.getTree()
    const node = findByText(tree.nodes, text)
    if (!node) {
      const visible = collectTexts(tree.nodes)
      throw new Error(`No element with text "${text}". Visible: ${JSON.stringify(visible)}`)
    }
    const cx = (node.bounds.left + node.bounds.right) / 2
    const cy = (node.bounds.top + node.bounds.bottom) / 2
    await this.tap(cx, cy)
  }

  async type(text: string): Promise<void> {
    await this.grpc.type({ text })
  }

  async typeIntoNth(index: number, text: string): Promise<void> {
    await this.grpc.typeIntoNth({ index, text })
  }

  async swipe(x1: number, y1: number, x2: number, y2: number, ms = 300): Promise<void> {
    await this.grpc.swipe({ x1, y1, x2, y2, ms })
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

  async disconnect(): Promise<void> {
    this.events.stop()
    this.grpc.close()
    await this.tunnel.close()
  }
}

function findById(nodes: AccessibilityNode[], id: string): AccessibilityNode | undefined {
  for (const n of nodes) {
    if (n.resource_id === id) return n
    const found = findById(n.children ?? [], id)
    if (found) return found
  }
  return undefined
}

function findByText(nodes: AccessibilityNode[], text: string): AccessibilityNode | undefined {
  for (const n of nodes) {
    if (n.text === text || n.content_desc === text) return n
    const found = findByText(n.children ?? [], text)
    if (found) return found
  }
  return undefined
}

function collectTexts(nodes: AccessibilityNode[]): string[] {
  const out: string[] = []
  for (const n of nodes) {
    if (n.text) out.push(n.text)
    out.push(...collectTexts(n.children ?? []))
  }
  return out
}
