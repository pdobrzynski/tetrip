import { Waiter } from './state/Waiter'
import { GrpcClient } from './transport/GrpcClient'
import { AccessibilityNode } from './state/StateDetector'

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
}

// ── Locator ───────────────────────────────────────────────────────────────────

export class Locator {
  constructor(
    readonly query: LocatorQuery,
    private readonly waiter: Waiter,
    private readonly grpc: GrpcClient,
    private readonly nthIndex?: number
  ) {}

  // Resolves this locator's node from a flat tree (nthIndex-aware).
  private resolveNode(nodes: AccessibilityNode[]): AccessibilityNode | undefined {
    if (this.nthIndex === undefined) return findNode(nodes, this.query)
    const all: AccessibilityNode[] = []
    collectMatches(nodes, this.query, all)
    return all[this.nthIndex]
  }

  // ── Multi-match ──────────────────────────────────────────────────────────────

  /**
   * Returns a new Locator targeting only the nth match (0-indexed).
   *
   * @example
   * const secondCheckbox = device.getByRole('checkbox').nth(1)
   * await device.getByRole('checkbox').nth(0).tap()
   */
  nth(n: number): Locator {
    return new Locator(this.query, this.waiter, this.grpc, n)
  }

  /** Snapshot: count of nodes currently matching this locator's query. */
  async count(): Promise<number> {
    const tree = await this.grpc.getTree()
    const all: AccessibilityNode[] = []
    collectMatches(tree.nodes, this.query, all)
    return all.length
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
    return this.waiter.waitUntil(
      tree => {
        const node = this.resolveNode(tree.nodes)
        switch (state) {
          case 'attached': return node !== undefined
          case 'detached': return node === undefined
          case 'visible':  return node !== undefined && node.visible
          case 'hidden':   return node === undefined || !node.visible
        }
      },
      timeout,
      `${describeQuery(this.query)}.waitFor({ state: '${state}' })`
    )
  }

  // ── Actions ─────────────────────────────────────────────────────────────────

  async tap(options: ActionOptions = {}): Promise<void> {
    const node = await this.waitForActionable(['attached', 'visible', 'enabled'], options.timeout ?? 5000)
    const cx = (node.bounds.left + node.bounds.right) / 2
    const cy = (node.bounds.top + node.bounds.bottom) / 2
    await this.grpc.tap({ x: cx, y: cy })
  }

  async type(text: string, options: ActionOptions = {}): Promise<void> {
    await this.waitForActionable(['attached', 'visible', 'enabled', 'editable'], options.timeout ?? 5000)

    const tree = await this.grpc.getTree()
    const target = this.resolveNode(tree.nodes)
    if (!target) throw new Error(`Element not found for type(): ${describeQuery(this.query)}`)

    const editables: AccessibilityNode[] = []
    collectEditable(tree.nodes, editables)
    const index = editables.indexOf(target)
    if (index === -1) throw new Error(`Element is not editable: ${describeQuery(this.query)}`)

    await this.grpc.typeIntoNth({ index, text })
  }

  async longPress(options: ActionOptions = {}): Promise<void> {
    const node = await this.waitForActionable(['attached', 'visible', 'enabled'], options.timeout ?? 5000)
    const cx = (node.bounds.left + node.bounds.right) / 2
    const cy = (node.bounds.top + node.bounds.bottom) / 2
    await this.grpc.longPress({ x: cx, y: cy })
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
    const node = await this.waitForActionable(['attached', 'visible'], options.timeout ?? 5000)
    const x1 = (node.bounds.left + node.bounds.right) / 2
    const y1 = (node.bounds.top + node.bounds.bottom) / 2

    let x2: number, y2: number
    if (target instanceof Locator) {
      const tree = await this.grpc.getTree()
      const targetNode = findNode(tree.nodes, target.query)
      if (!targetNode) throw new Error(`dragTo target not found: ${describeQuery(target.query)}`)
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
    const node = await this.waitForActionable(['attached', 'visible'], options.timeout ?? 5000)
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
    const node = await this.waitForActionable(['attached', 'visible'], options.timeout ?? 5000)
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
    const tree = await this.grpc.getTree()
    const node = this.resolveNode(tree.nodes)
    return node?.text || node?.content_desc || undefined
  }

  /** Snapshot: true if the element exists and is visible. No retrying. */
  async isVisible(): Promise<boolean> {
    const tree = await this.grpc.getTree()
    return CHECK_FN.visible(this.resolveNode(tree.nodes))
  }

  /** Snapshot: true if the element exists and is enabled. No retrying. */
  async isEnabled(): Promise<boolean> {
    const tree = await this.grpc.getTree()
    return CHECK_FN.enabled(this.resolveNode(tree.nodes))
  }

  /** Snapshot: true if the element exists and is editable. No retrying. */
  async isEditable(): Promise<boolean> {
    const tree = await this.grpc.getTree()
    return CHECK_FN.editable(this.resolveNode(tree.nodes))
  }

  /** Snapshot: true if the element exists and is clickable. No retrying. */
  async isClickable(): Promise<boolean> {
    const tree = await this.grpc.getTree()
    return CHECK_FN.clickable(this.resolveNode(tree.nodes))
  }

  // ── Internal ─────────────────────────────────────────────────────────────────

  waitForNode(
    predicate: (node: AccessibilityNode | undefined) => boolean,
    timeout: number,
    label: string
  ): Promise<void> {
    return this.waiter.waitUntil(
      tree => predicate(this.resolveNode(tree.nodes)),
      timeout,
      label
    )
  }

  /**
   * Polls until all required checks pass, then returns the node.
   * If 'visible' keeps failing while the element is attached (or not yet in the
   * LazyColumn viewport), automatically scrolls the nearest scrollable container
   * downward — Playwright-style scroll-into-view before actions.
   */
  private async waitForActionable(checks: ActionCheck[], timeout: number): Promise<AccessibilityNode> {
    const deadline = Date.now() + timeout
    const startTime = Date.now()
    let didScroll = false

    while (true) {
      const tree = await this.grpc.getTree()
      const node = this.resolveNode(tree.nodes)
      const results = checks.map(check => ({ check, passed: CHECK_FN[check](node) }))

      if (results.every(r => r.passed)) {
        if (!didScroll) return node!

        // Element just became visible after a scroll — the fling animation may
        // still be running and bounds are in-flight. Wait for it to settle
        // (also pushes us past the daemon's cache TTL so the next fetch is fresh),
        // then verify the element is still visible with stable coordinates.
        await new Promise(r => setTimeout(r, 250))
        const settled = await this.grpc.getTree()
        const settledNode = this.resolveNode(settled.nodes)
        if (settledNode && checks.every(c => CHECK_FN[c](settledNode))) return settledNode
        // Bounced back or still animating — continue the loop.
        continue
      }

      if (Date.now() >= deadline) {
        const checkLines = results
          .map(r => `  ${r.passed ? '✓' : '✗'} ${r.check}`)
          .join('\n')
        throw new Error(
          `Timed out after ${timeout}ms\n\n` +
          `  ${describeQuery(this.query)} actionability checks\n\n` +
          checkLines
        )
      }

      // Auto-scroll: after a 300ms grace period (lets the element appear without
      // scrolling), continuously scroll whenever 'visible' is failing. The swipe
      // duration (~400ms) naturally paces the loop — no extra delay between
      // attempts, giving smooth continuous scrolling rather than stop-and-go.
      if (checks.includes('visible') && !CHECK_FN.visible(node) && Date.now() - startTime > 200) {
        const scrollable = (tree.nodes as AccessibilityNode[]).find(n => n.scrollable)
        if (scrollable) {
          didScroll = true
          await this.scrollNode(scrollable, 'down')
          continue  // re-check immediately after the swipe; skip the 100ms wait
        }
      }

      await new Promise(r => setTimeout(r, 100))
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
    // Direction is where content moves; finger swipes the opposite way.
    const defaultDist = direction === 'up' || direction === 'down'
      ? (node.bounds.bottom - node.bounds.top) * 0.6
      : (node.bounds.right - node.bounds.left) * 0.6
    const dist = distance ?? defaultDist

    let x2 = cx, y2 = cy
    switch (direction) {
      case 'down':  y2 = cy - dist; break  // content ↓ → finger ↑
      case 'up':    y2 = cy + dist; break  // content ↑ → finger ↓
      case 'right': x2 = cx - dist; break  // content → → finger ←
      case 'left':  x2 = cx + dist; break  // content ← → finger →
    }

    await this.grpc.swipe({ x1: cx, y1: cy, x2, y2, ms: 400 })
  }
}

// ── Tree helpers ──────────────────────────────────────────────────────────────

/**
 * DFS first-match search.
 * The daemon returns a flat array so children recursion is a no-op in practice,
 * but we keep it for forward compatibility if nesting is ever added.
 */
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

function collectMatches(nodes: AccessibilityNode[], query: LocatorQuery, result: AccessibilityNode[]): void {
  for (const n of nodes) {
    if (matches(n, query)) result.push(n)
    collectMatches(n.children ?? [], query, result)
  }
}

function collectEditable(nodes: AccessibilityNode[], result: AccessibilityNode[]): void {
  for (const n of nodes) {
    if (n.editable) result.push(n)
    collectEditable(n.children ?? [], result)
  }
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
