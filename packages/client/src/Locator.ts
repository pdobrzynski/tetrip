import { Waiter } from './state/Waiter'
import { TreeCache } from './state/TreeCache'
import { GrpcClient, QueryLocator } from './transport/GrpcClient'
import { AccessibilityNode } from './state/StateDetector'

// ── ActionEvent ───────────────────────────────────────────────────────────────

export type ActionEvent =
  | { action: 'tap';       target: string }
  | { action: 'type';      target: string; text: string }
  | { action: 'longPress'; target: string }
  | { action: 'dragTo';    from: string; to: string }
  | { action: 'swipe';     target: string; direction: string }
  | { action: 'scroll';    target: string; direction: string }
  | { action: 'goBack' }
  | { action: 'batch';     steps: string[] }
  | { action: 'assert';    assertion: string; target: string; result: 'pass' | 'fail' }

// ── Bounds ────────────────────────────────────────────────────────────────────

export type BoundsQuery =
  | { left: number; top: number; right: number; bottom: number; tolerance?: number }
  | { left: number; top: number; width: number; height: number; tolerance?: number }

function normaliseBounds(q: BoundsQuery): { left: number; top: number; right: number; bottom: number; tolerance: number } {
  const tolerance = q.tolerance ?? 0
  if ('right' in q) return { left: q.left, top: q.top, right: q.right, bottom: q.bottom, tolerance }
  return { left: q.left, top: q.top, right: q.left + q.width, bottom: q.top + q.height, tolerance }
}

// ── Query ─────────────────────────────────────────────────────────────────────

export interface LocatorQuery {
  /** Exact match on node.text (visible label) */
  text?: string
  /** Exact match on node.content_desc (accessibility description) */
  contentDesc?: string
  /** Suffix match on node.resource_id — works with Compose testTag values */
  resourceId?: string
  /** Partial case-insensitive match on node.class_name. Used internally by getByRole. */
  className?: string
  /** Matches node.text OR node.content_desc. Used by getByRole({ name }). */
  name?: string
  /** Match by screen bounds. Last resort. Supports optional tolerance (px). */
  bounds?: BoundsQuery
}

// ── Wait options ──────────────────────────────────────────────────────────────

export type ElementState = 'attached' | 'detached' | 'visible' | 'hidden'

export interface WaitForOptions {
  state?: ElementState
  timeout?: number
}

// ── Actionability checks ──────────────────────────────────────────────────────

export type ActionCheck =
  | 'attached'   // node exists in the tree
  | 'visible'    // node.visible  (isVisibleToUser)
  | 'enabled'    // node.enabled  (isEnabled)
  | 'editable'   // node.editable (isEditable)
  | 'clickable'  // node.clickable
  | 'focused'    // node.focused

const CHECK_FN: Record<ActionCheck, (node: AccessibilityNode | undefined) => boolean> = {
  attached:  node => node !== undefined,
  visible:   node => node !== undefined && node.visible,
  enabled:   node => node !== undefined && node.enabled,
  editable:  node => node !== undefined && node.editable,
  clickable: node => node !== undefined && node.clickable,
  focused:   node => node !== undefined && node.focused,
}

export interface ActionOptions {
  /** How long to wait for actionability checks to pass. Default: 5000ms. */
  timeout?: number
  /**
   * Scroll the nearest scrollable container forward while waiting for the element
   * to become visible. Useful for elements inside long lists. Default: false.
   */
  scrollIntoView?: boolean
}

// ── Locator ───────────────────────────────────────────────────────────────────

export class Locator {
  constructor(
    readonly query: LocatorQuery,
    private readonly waiter: Waiter,
    private readonly treeCache: TreeCache,
    private readonly grpc: GrpcClient,
    private readonly nthIndex?: number,
    private readonly onAction?: (e: ActionEvent) => void,
  ) {}

  /** Emit an action event — used by LocatorAssert to record assertion outcomes. */
  recordAction(e: ActionEvent): void {
    this.onAction?.(e)
  }

  /**
   * Resolve this locator's node from the current index snapshot.
   * No RPC — call treeCache.get() or treeCache.invalidate()+get() first
   * to ensure the snapshot is up to date.
   */
  private resolveNode(): AccessibilityNode | undefined {
    const all = this.treeCache.query(this.query)
    return this.nthIndex === undefined ? all[0] : all[this.nthIndex]
  }

  // ── Multi-match ──────────────────────────────────────────────────────────────

  /**
   * Returns a new Locator that adds extra query constraints on top of this one.
   * All criteria must match on the same node (AND semantics).
   *
   * @example
   * // Narrow "all buttons" to "enabled buttons labelled Submit":
   * device.getByRole('button').filter({ text: 'Submit' })
   * // Combine role + resource-id suffix:
   * device.getByRole('textbox').filter({ resourceId: 'input_email' })
   */
  filter(criteria: LocatorQuery): Locator {
    return new Locator(
      { ...this.query, ...criteria },
      this.waiter,
      this.treeCache,
      this.grpc,
      this.nthIndex,
      this.onAction,
    )
  }

  /**
   * Returns a new Locator targeting only the nth match (0-indexed).
   *
   * @example
   * const secondCheckbox = device.getByRole('checkbox').nth(1)
   * await device.getByRole('checkbox').nth(0).tap()
   */
  nth(n: number): Locator {
    return new Locator(this.query, this.waiter, this.treeCache, this.grpc, n, this.onAction)
  }

  first(): Locator {
    return this.nth(0)
  }

  async last(): Promise<Locator> {
    const n = await this.count()
    if (n === 0) throw new Error(`last(): ${describeQuery(this.query)} — no elements found`)
    return this.nth(n - 1)
  }

  /** Snapshot: count of nodes currently matching this locator's query. */
  async count(): Promise<number> {
    await this.treeCache.get()
    return this.treeCache.query(this.query).length
  }

  /**
   * Snapshot: all matching nodes as individual Locators (indexed via nth).
   *
   * @example
   * const checkboxes = await device.getByRole('checkbox').all()
   * for (const cb of checkboxes) await cb.tap()
   */
  async all(): Promise<Locator[]> {
    const n = await this.count()
    return Array.from({ length: n }, (_, i) => this.nth(i))
  }

  // ── State waits ─────────────────────────────────────────────────────────────

  waitFor({ state = 'visible', timeout = 5000 }: WaitForOptions = {}): Promise<void> {
    const stack = callerStack()
    return this.waiter.waitUntil(
      _tree => {
        const node = this.resolveNode()
        switch (state) {
          case 'attached': return node !== undefined
          case 'detached': return node === undefined
          case 'visible':  return node !== undefined && node.visible
          case 'hidden':   return node === undefined || !node.visible
        }
      },
      timeout,
      `${describeQuery(this.query)}.waitFor({ state: '${state}' })`,
      stack
    )
  }

  // ── Actions ─────────────────────────────────────────────────────────────────

  async tap(options: ActionOptions = {}): Promise<void> {
    const stack = callerStack()
    this.onAction?.({ action: 'tap', target: describeQuery(this.query) })
    const timeout = options.timeout ?? 5000
    const ql = toQueryLocator(this.query, this.nthIndex)
    if (ql) {
      await this.assertUnique('tap', stack)
      const res = await this.grpc.interact({ query: ql, tap: true, scroll_into_view: options.scrollIntoView, wait: { timeout_ms: timeout } })
      if (!res.success) throw actionError(`tap(): ${describeQuery(this.query)} — ${res.error}`, stack)
      return
    }
    // Fallback for bounds queries or nth > 0 — client-side resolution.
    const node = await this.waitForActionable(['attached', 'visible', 'enabled'], timeout, options.scrollIntoView ?? false)
    await this.grpc.tap({ x: (node.bounds.left + node.bounds.right) / 2, y: (node.bounds.top + node.bounds.bottom) / 2 })
  }

  async type(text: string, options: ActionOptions = {}): Promise<void> {
    const stack = callerStack()
    this.onAction?.({ action: 'type', target: describeQuery(this.query), text })
    const timeout = options.timeout ?? 5000
    const ql = toQueryLocator(this.query, this.nthIndex)
    if (ql) {
      await this.assertUnique('type', stack)
      const res = await this.grpc.interact({ query: ql, type_text: text, scroll_into_view: options.scrollIntoView, wait: { timeout_ms: timeout } })
      if (!res.success) throw actionError(`type(): ${describeQuery(this.query)} — ${res.error}`, stack)
      return
    }
    // Fallback for bounds queries or nth > 0 — client-side resolution.
    await this.waitForActionable(['attached', 'visible', 'enabled', 'editable'], timeout, options.scrollIntoView ?? false)
    const target = this.resolveNode()
    if (!target) throw actionError(`type(): ${describeQuery(this.query)} — not found`, stack)
    const editables = this.treeCache.editableNodes()
    const index = editables.indexOf(target)
    if (index === -1) throw actionError(`type(): ${describeQuery(this.query)} — not editable`, stack)
    await this.grpc.typeIntoNth({ index, text })
  }

  async longPress(options: ActionOptions = {}): Promise<void> {
    const stack = callerStack()
    this.onAction?.({ action: 'longPress', target: describeQuery(this.query) })
    const timeout = options.timeout ?? 5000
    const ql = toQueryLocator(this.query, this.nthIndex)
    if (ql) {
      await this.assertUnique('longPress', stack)
      const res = await this.grpc.interact({ query: ql, long_press: true, scroll_into_view: options.scrollIntoView, wait: { timeout_ms: timeout } })
      if (!res.success) throw actionError(`longPress(): ${describeQuery(this.query)} — ${res.error}`, stack)
      return
    }
    // Fallback for bounds queries or nth > 0 — client-side resolution.
    const node = await this.waitForActionable(['attached', 'visible', 'enabled'], timeout, options.scrollIntoView ?? false)
    await this.grpc.longPress({ x: (node.bounds.left + node.bounds.right) / 2, y: (node.bounds.top + node.bounds.bottom) / 2 })
  }

  /**
   * Drag this element to another locator or absolute bounds.
   *
   * @example
   * await card.dragTo(dropZone)
   * await card.dragTo({ left: 100, top: 400, width: 80, height: 80 })
   * await card.dragTo(dropZone, { duration: 1500 })
   */
  async dragTo(target: Locator | BoundsQuery, options: ActionOptions & { duration?: number } = {}): Promise<void> {
    const stack = callerStack()
    this.onAction?.({
      action: 'dragTo',
      from: describeQuery(this.query),
      to: target instanceof Locator ? describeQuery(target.query) : '(bounds)',
    })
    const node = await this.waitForActionable(['attached', 'visible'], options.timeout ?? 5000)
    const x1 = (node.bounds.left + node.bounds.right) / 2
    const y1 = (node.bounds.top + node.bounds.bottom) / 2

    let x2: number, y2: number
    if (target instanceof Locator) {
      // Both locators share the same treeCache — snapshot is already fresh from waitForActionable.
      const targetNode = target.resolveNode()
      if (!targetNode) throw actionError(`dragTo(): target ${describeQuery(target.query)} — not found`, stack)
      x2 = (targetNode.bounds.left + targetNode.bounds.right) / 2
      y2 = (targetNode.bounds.top + targetNode.bounds.bottom) / 2
    } else {
      const nb = normaliseBounds(target)
      x2 = (nb.left + nb.right) / 2
      y2 = (nb.top + nb.bottom) / 2
    }

    await this.grpc.swipe({ x1, y1, x2, y2, ms: options.duration ?? 1000 })
  }

  /**
   * Scroll this element's content in the given direction.
   * Targets scrollable containers (ScrollView, LazyColumn, etc.).
   * `direction` is where the **content** moves, not the finger:
   * `'down'` reveals more content below (finger swipes up).
   *
   * @example
   * await device.getById('list_items').scroll({ direction: 'down' })
   * await device.getById('list_items').scroll({ direction: 'up', distance: 500 })
   */
  async scroll(
    options: { direction: 'up' | 'down' | 'left' | 'right'; distance?: number } & ActionOptions = { direction: 'down' }
  ): Promise<void> {
    const stack = callerStack()
    this.onAction?.({ action: 'scroll', target: describeQuery(this.query), direction: options.direction })
    const timeout = options.timeout ?? 5000
    const ql = toQueryLocator(this.query, this.nthIndex)
    if (ql) {
      await this.assertUnique('scroll', stack)
      const res = await this.grpc.interact({
        query: ql,
        scroll_content: { direction: options.direction, ...(options.distance !== undefined && { distance_px: options.distance }) },
        wait: { timeout_ms: timeout },
      })
      if (!res.success) throw actionError(`scroll(): ${describeQuery(this.query)} — ${res.error}`, stack)
      return
    }
    // Fallback for bounds queries or nth > 0 — client-side resolution.
    const node = await this.waitForActionable(['attached', 'visible'], timeout)
    await this.scrollNode(node, options.direction, options.distance)
  }

  /**
   * Swipe from this element's center in the given direction.
   * For directional gestures on elements — swipe-to-delete, pull-to-refresh.
   * `direction` is the **finger** direction (opposite convention to `scroll`).
   *
   * @example
   * await device.getById('swipeable_item_0').swipe('left')           // swipe-to-delete
   * await device.getById('container').swipe('down', { distance: 300 })  // pull-to-refresh
   */
  async swipe(
    direction: 'up' | 'down' | 'left' | 'right',
    options: ActionOptions & { distance?: number } = {}
  ): Promise<void> {
    const stack = callerStack()
    this.onAction?.({ action: 'swipe', target: describeQuery(this.query), direction })
    const timeout = options.timeout ?? 5000
    const ql = toQueryLocator(this.query, this.nthIndex)
    if (ql) {
      await this.assertUnique('swipe', stack)
      const res = await this.grpc.interact({
        query: ql,
        swipe_finger: { direction, ...(options.distance !== undefined && { distance_px: options.distance }) },
        wait: { timeout_ms: timeout },
      })
      if (!res.success) throw actionError(`swipe(): ${describeQuery(this.query)} — ${res.error}`, stack)
      return
    }
    // Fallback for bounds queries or nth > 0 — client-side resolution.
    const node = await this.waitForActionable(['attached', 'visible'], timeout)
    const cx = (node.bounds.left + node.bounds.right) / 2
    const cy = (node.bounds.top + node.bounds.bottom) / 2
    const dist = options.distance ?? 300
    let x2 = cx, y2 = cy
    switch (direction) {
      case 'up':    y2 = cy - dist; break
      case 'down':  y2 = cy + dist; break
      case 'left':  x2 = cx - dist; break
      case 'right': x2 = cx + dist; break
    }
    await this.grpc.swipe({ x1: cx, y1: cy, x2, y2, ms: 300 })
  }

  // ── Snapshot queries ─────────────────────────────────────────────────────────

  /** Returns the node's text (or content_desc fallback), or undefined if not found. */
  async getText(): Promise<string | undefined> {
    await this.treeCache.get()
    const node = this.resolveNode()
    return node?.text || node?.content_desc || undefined
  }

  /** Snapshot: true if the element exists and is checked (CheckBox, Switch, RadioButton). No retrying. */
  async isChecked(): Promise<boolean> {
    await this.treeCache.get()
    return this.resolveNode()?.checked ?? false
  }

  /** Snapshot: true if the element exists and is visible. No retrying. */
  async isVisible(): Promise<boolean> {
    await this.treeCache.get()
    return CHECK_FN.visible(this.resolveNode())
  }

  /** Snapshot: true if the element exists and is enabled. No retrying. */
  async isEnabled(): Promise<boolean> {
    await this.treeCache.get()
    return CHECK_FN.enabled(this.resolveNode())
  }

  /** Snapshot: true if the element exists and is editable. No retrying. */
  async isEditable(): Promise<boolean> {
    await this.treeCache.get()
    return CHECK_FN.editable(this.resolveNode())
  }

  /** Snapshot: true if the element exists and is clickable. No retrying. */
  async isClickable(): Promise<boolean> {
    await this.treeCache.get()
    return CHECK_FN.clickable(this.resolveNode())
  }

  /**
   * Snapshot: returns the value of any named field on the underlying
   * `AccessibilityNode`. Useful for attributes that don't have a dedicated
   * helper (`node_key`, `content_hash`, `bounds`, etc.).
   *
   * @example
   * const key  = await locator.getAttribute('node_key')
   * const rect = await locator.getAttribute('bounds')
   * const hint = await locator.getAttribute('content_desc')
   */
  async getAttribute<K extends keyof AccessibilityNode>(name: K): Promise<AccessibilityNode[K] | undefined> {
    await this.treeCache.get()
    return this.resolveNode()?.[name]
  }

  /**
   * Clears the content of an editable field via `ACTION_SET_TEXT` (no extra
   * tap or focus gesture required). Safe to call before `type()` when the
   * field may already contain text.
   *
   * @example
   * await device.getById('input_search').clearText()
   * await device.getById('input_search').type('new query')
   */
  async clearText(options: ActionOptions = {}): Promise<void> {
    const stack = callerStack()
    const timeout = options.timeout ?? 5000
    const ql = toQueryLocator(this.query, this.nthIndex)
    if (ql) {
      await this.assertUnique('clearText', stack)
      const res = await this.grpc.interact({ query: ql, clear_text: true, scroll_into_view: options.scrollIntoView, wait: { timeout_ms: timeout } })
      if (!res.success) throw actionError(`clearText(): ${describeQuery(this.query)} — ${res.error}`, stack)
      return
    }
    // Fallback for bounds queries or nth > 0 — client-side resolution.
    await this.waitForActionable(['attached', 'visible', 'enabled', 'editable'], timeout, options.scrollIntoView ?? false)
    const target = this.resolveNode()
    if (!target) throw actionError(`clearText(): ${describeQuery(this.query)} — not found`, stack)
    const editables = this.treeCache.editableNodes()
    const index = editables.indexOf(target)
    if (index === -1) throw actionError(`clearText(): ${describeQuery(this.query)} — not editable`, stack)
    await this.grpc.clearText({ index })
  }

  // ── Internal ─────────────────────────────────────────────────────────────────

  private async assertUnique(action: string, stack: string): Promise<void> {
    if (this.nthIndex !== undefined) return
    await this.treeCache.get()
    const count = this.treeCache.query(this.query).length
    if (count > 1) {
      throw actionError(
        `${action}(): ${describeQuery(this.query)} — matched ${count} elements, use .nth() or .filter() to target one`,
        stack
      )
    }
  }

  waitForNode(
    predicate: (node: AccessibilityNode | undefined) => boolean,
    timeout: number,
    label: string,
    stack?: string
  ): Promise<void> {
    return this.waiter.waitUntil(
      _tree => predicate(this.resolveNode()),
      timeout,
      label,
      stack
    )
  }

  /**
   * Waits until all required checks pass, then returns the node.
   * Starts with one fresh fetch, then relies on applyDiffs() keeping the cache
   * current after every event — no extra RPC per iteration.
   * If 'visible' keeps failing while the element is attached, automatically
   * scrolls the nearest scrollable container downward (scroll-into-view).
   */
  private async waitForActionable(checks: ActionCheck[], timeout: number, scrollIntoView = false): Promise<AccessibilityNode> {
    const deadline = Date.now() + timeout
    const startTime = Date.now()

    // One fresh fetch at the start — after this, Device.ts keeps the cache
    // current via applyDiffs(), so get() inside the loop is always a cache hit
    // (or shares an already-in-flight RPC on 0-diff events).
    this.treeCache.invalidate()

    while (true) {
      await this.treeCache.get()

      const node = this.resolveNode()  // O(1) from the rebuilt index
      const results = checks.map(check => ({ check, passed: CHECK_FN[check](node) }))

      if (results.every(r => r.passed)) return node!

      if (Date.now() >= deadline) {
        throw new Error(
          `${describeQuery(this.query)} not actionable after ${timeout}ms\n` +
          results.map(r => `  ${r.passed ? '✓' : '✗'} ${r.check}`).join('\n')
        )
      }

      // Auto-scroll: use ACTION_SCROLL_FORWARD after a 200ms grace period.
      // Only when scrollIntoView is explicitly opted in — matches the behaviour
      // of the primary interact path (daemon also defaults scroll_into_view=false).
      if (scrollIntoView && checks.includes('visible') && !CHECK_FN.visible(node) && Date.now() - startTime > 200) {
        const tree = await this.treeCache.get()
        const scrollable = tree.nodes.find(n => n.scrollable)
        if (scrollable) {
          await this.grpc.scroll({
            node_key: scrollable.node_key || scrollable.resource_id,
            forward: true,
          })
          await this.waiter.nextChange(200)  // wait for tree to reflect the new scroll position
          this.treeCache.invalidate()        // scroll changed positions — next get() must be fresh
          continue
        }
      }

      // Wake immediately on the next UI event; 100ms fallback if none fires.
      await this.waiter.nextChange(100)
    }
  }

  /** Issues a swipe on the given node to scroll its content in `direction`. */
  private async scrollNode(
    node: AccessibilityNode,
    direction: 'up' | 'down' | 'left' | 'right',
    distance?: number
  ): Promise<void> {
    const cx = (node.bounds.left + node.bounds.right) / 2
    const cy = (node.bounds.top + node.bounds.bottom) / 2
    const defaultDist = direction === 'up' || direction === 'down'
      ? (node.bounds.bottom - node.bounds.top) * 0.6
      : (node.bounds.right - node.bounds.left) * 0.6
    const dist = distance ?? defaultDist

    let x2 = cx, y2 = cy
    switch (direction) {
      case 'down':  y2 = cy - dist; break
      case 'up':    y2 = cy + dist; break
      case 'right': x2 = cx - dist; break
      case 'left':  x2 = cx + dist; break
    }

    await this.grpc.swipe({ x1: cx, y1: cy, x2, y2, ms: 400 })
  }
}

// ── Error helpers ─────────────────────────────────────────────────────────────

// Captures the stack above the calling action method so thrown errors point
// at the user's test code rather than internal Locator frames.
// Must be called synchronously (before any await) at the top of each public action.
export function callerStack(): string {
  return new Error().stack!.split('\n').slice(3).join('\n')
}

function actionError(message: string, stack: string): Error {
  const err = new Error(message)
  err.stack = `${message}\n${stack}`
  return err
}

// ── Tree helpers (kept for external use by Device.ts helpers) ─────────────────

/**
 * Converts a LocatorQuery to the proto QueryLocator wire shape.
 * Returns null when the query uses features the daemon can't handle
 * (name OR-match, bounds, or nth > 0), so callers can fall back to
 * the client-side resolution path.
 */
function toQueryLocator(q: LocatorQuery, nthIndex?: number): QueryLocator | null {
  if (q.bounds !== undefined) return null
  if (nthIndex !== undefined && nthIndex !== 0) return null
  return {
    ...(q.resourceId  !== undefined && { resource_id:  q.resourceId  }),
    ...(q.text        !== undefined && { text:         q.text        }),
    ...(q.contentDesc !== undefined && { content_desc: q.contentDesc }),
    ...(q.className   !== undefined && { class_name:   q.className   }),
    ...(q.name        !== undefined && { name:         q.name        }),
  }
}

export function findNode(
  nodes: AccessibilityNode[],
  query: LocatorQuery
): AccessibilityNode | undefined {
  for (const n of nodes) {
    if (matches(n, query)) return n
    const found = findNode(n.children ?? [], query)
    if (found) return found
  }
  return undefined
}

function matches(node: AccessibilityNode, query: LocatorQuery): boolean {
  if (query.text        !== undefined && node.text !== query.text) return false
  if (query.contentDesc !== undefined && node.content_desc !== query.contentDesc) return false
  if (query.resourceId  !== undefined && !node.resource_id.endsWith(query.resourceId)) return false
  if (query.className   !== undefined && !node.class_name.toLowerCase().includes(query.className.toLowerCase())) return false
  if (query.name        !== undefined && node.text !== query.name && node.content_desc !== query.name) return false
  if (query.bounds      !== undefined) {
    const { left, top, right, bottom, tolerance } = normaliseBounds(query.bounds)
    const b = node.bounds
    if (Math.abs(b.left - left) > tolerance || Math.abs(b.top - top) > tolerance) return false
    if (Math.abs(b.right - right) > tolerance || Math.abs(b.bottom - bottom) > tolerance) return false
  }
  return true
}

export function describeQuery(query: LocatorQuery): string {
  const parts: string[] = []
  if (query.text        !== undefined) parts.push(`text: '${query.text}'`)
  if (query.contentDesc !== undefined) parts.push(`contentDesc: '${query.contentDesc}'`)
  if (query.resourceId  !== undefined) parts.push(`resourceId: '${query.resourceId}'`)
  if (query.className   !== undefined) parts.push(`className: '${query.className}'`)
  if (query.name        !== undefined) parts.push(`name: '${query.name}'`)
  if (query.bounds      !== undefined) {
    const { left, top, right, bottom, tolerance } = normaliseBounds(query.bounds)
    const t = tolerance > 0 ? ` ±${tolerance}px` : ''
    parts.push(`bounds: (${left},${top})→(${right},${bottom})${t}`)
  }
  return `locator({ ${parts.join(', ')} })`
}
