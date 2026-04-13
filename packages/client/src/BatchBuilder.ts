import { GrpcClient } from './transport/GrpcClient'
import { TreeCache } from './state/TreeCache'
import { Waiter } from './state/Waiter'
import { Locator, ActionEvent, describeQuery } from './Locator'

// ── Pending action types (pre-resolution) ─────────────────────────────────────

type PendingAction =
  | { kind: 'tap';          x: number; y: number }
  | { kind: 'tap_loc';      locator: Locator }
  | { kind: 'long_press';   x: number; y: number }
  | { kind: 'longpress_loc'; locator: Locator }
  | { kind: 'type_text';    text: string }
  | { kind: 'type_into';    locator: Locator; text: string }
  | { kind: 'swipe';        x1: number; y1: number; x2: number; y2: number; ms: number }
  | { kind: 'go_back' }
  | { kind: 'hide_keyboard' }
  | { kind: 'wait_visible'; locator: Locator; timeout: number }
  | { kind: 'wait_hidden';  locator: Locator; timeout: number }
  | { kind: 'delay';        ms: number }

// ── BatchResult ───────────────────────────────────────────────────────────────

export interface BatchResult {
  success:  boolean
  failedAt: number  // index of first failed action; -1 if all passed
  error:    string
  results:  Array<{ success: boolean; error: string }>
}

// ── BatchBuilder ──────────────────────────────────────────────────────────────

/**
 * Queues multiple actions and sends them in a single gRPC round-trip.
 *
 * Locators are resolved from the current TreeCache snapshot at run() time —
 * no extra getTree() RPC is needed if the cache is already warm.
 *
 * @example
 * await device.batch()
 *   .tap(device.getById('btn_email'))
 *   .typeText('user@example.com')
 *   .tap(device.getById('btn_password'))
 *   .typeText('secret')
 *   .tap(device.getById('btn_login'))
 *   .waitVisible(device.getById('dashboard'), 5000)
 *   .run()
 */
export class BatchBuilder {
  private readonly pending: PendingAction[] = []

  constructor(
    private readonly treeCache: TreeCache,
    private readonly waiter: Waiter,
    private readonly grpc: GrpcClient,
    private readonly onAction?: (e: ActionEvent) => void,
  ) {}

  // ── Gesture actions ──────────────────────────────────────────────────────────

  /** Tap at raw screen coordinates. */
  tapAt(x: number, y: number): this {
    this.pending.push({ kind: 'tap', x, y })
    return this
  }

  /** Tap the center of the element matched by a locator. */
  tap(locator: Locator): this {
    this.pending.push({ kind: 'tap_loc', locator })
    return this
  }

  /** Long-press at raw screen coordinates. */
  longPressAt(x: number, y: number): this {
    this.pending.push({ kind: 'long_press', x, y })
    return this
  }

  /** Long-press the center of the element matched by a locator. */
  longPress(locator: Locator): this {
    this.pending.push({ kind: 'longpress_loc', locator })
    return this
  }

  /**
   * Type text into the currently focused element.
   * Use typeInto() when you need to target a specific field.
   */
  typeText(text: string): this {
    this.pending.push({ kind: 'type_text', text })
    return this
  }

  /** Type text into the element matched by a locator. */
  typeInto(locator: Locator, text: string): this {
    this.pending.push({ kind: 'type_into', locator, text })
    return this
  }

  swipe(x1: number, y1: number, x2: number, y2: number, ms = 300): this {
    this.pending.push({ kind: 'swipe', x1, y1, x2, y2, ms })
    return this
  }

  goBack(): this {
    this.pending.push({ kind: 'go_back' })
    return this
  }

  hideKeyboard(): this {
    this.pending.push({ kind: 'hide_keyboard' })
    return this
  }

  // ── Wait conditions (executed on-device, no round-trip) ──────────────────────

  /** Daemon polls until the matched node is visible, or timeout elapses. */
  waitVisible(locator: Locator, timeout = 5000): this {
    this.pending.push({ kind: 'wait_visible', locator, timeout })
    return this
  }

  /** Daemon polls until the matched node is gone/hidden, or timeout elapses. */
  waitHidden(locator: Locator, timeout = 5000): this {
    this.pending.push({ kind: 'wait_hidden', locator, timeout })
    return this
  }

  /** Daemon sleeps for the given number of milliseconds. */
  delay(ms: number): this {
    this.pending.push({ kind: 'delay', ms })
    return this
  }

  // ── Execute ──────────────────────────────────────────────────────────────────

  /**
   * Resolves all locators from the current snapshot and sends the full batch
   * in a single gRPC call. Throws if any action fails (error message includes
   * which step failed and why).
   */
  async run(options: { timeout?: number } = {}): Promise<BatchResult> {
    const perStepTimeout = options.timeout ?? 5_000

    this.onAction?.({ action: 'batch', steps: this.pending.map(describePending) })

    // Resolve each step independently so every locator-based action gets its own
    // full auto-wait budget rather than sharing a single deadline across all steps.
    const actions: object[] = []
    for (let i = 0; i < this.pending.length; i++) {
      actions.push(await this.resolveStep(this.pending[i], i, perStepTimeout))
    }

    const raw = await this.grpc.batchActions({ actions })

    const result: BatchResult = {
      success:  raw.success,
      failedAt: raw.failed_at,
      error:    raw.error,
      results:  raw.results,
    }

    if (!result.success) {
      const step = result.failedAt >= 0 ? ` at step ${result.failedAt}` : ''
      throw new Error(`Batch failed${step}: ${result.error}`)
    }

    return result
  }

  // ── Resolution ────────────────────────────────────────────────────────────────

  /**
   * Resolves a single pending action, retrying locator lookups with fresh
   * snapshots until `timeout` elapses. Coordinate/text actions resolve
   * immediately — they carry no element reference to wait for.
   */
  private async resolveStep(p: PendingAction, step: number, timeout: number): Promise<object> {
    if (
      p.kind === 'tap'         ||
      p.kind === 'long_press'  ||
      p.kind === 'type_text'   ||
      p.kind === 'swipe'       ||
      p.kind === 'go_back'     ||
      p.kind === 'hide_keyboard' ||
      p.kind === 'delay'
    ) {
      return this.resolve(p, step)
    }

    const deadline = Date.now() + timeout

    // One fresh fetch before we start — after this, applyDiffs keeps the
    // cache current so get() inside the loop is always a cache hit.
    this.treeCache.invalidate()
    await this.treeCache.get()

    while (true) {
      try {
        return this.resolve(p, step)
      } catch (e: unknown) {
        if (Date.now() >= deadline) throw e
        // Wake on the next event (daemon watchdog fires within 200 ms for any
        // tree change) rather than spinning with back-to-back RPCs.
        await this.waiter.nextChange(100)
      }
    }
  }

  private resolve(p: PendingAction, stepIndex: number): object {
    switch (p.kind) {
      case 'tap': {
        return { tap: { x: p.x, y: p.y } }
      }
      case 'tap_loc': {
        const key = this.nodeKeyOf(p.locator, stepIndex)
        return { tap_by_key: { node_key: key } }
      }
      case 'long_press': {
        return { long_press: { x: p.x, y: p.y } }
      }
      case 'longpress_loc': {
        const key = this.nodeKeyOf(p.locator, stepIndex)
        return { long_press_by_key: { node_key: key } }
      }
      case 'type_text': {
        return { type_text: { text: p.text } }
      }
      case 'type_into': {
        const index = this.editableIndexOf(p.locator, stepIndex)
        return { type_nth: { index, text: p.text } }
      }
      case 'swipe': {
        return { swipe: { x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2, ms: p.ms } }
      }
      case 'go_back': {
        return { go_back: true }
      }
      case 'hide_keyboard': {
        return { hide_keyboard: true }
      }
      case 'wait_visible': {
        const key = this.nodeKeyOf(p.locator, stepIndex)
        return { wait: { kind: 'NODE_VISIBLE', node_key: key, timeout_ms: p.timeout } }
      }
      case 'wait_hidden': {
        const key = this.nodeKeyOf(p.locator, stepIndex)
        return { wait: { kind: 'NODE_HIDDEN', node_key: key, timeout_ms: p.timeout } }
      }
      case 'delay': {
        return { wait: { kind: 'DELAY', delay_ms: p.ms } }
      }
    }
  }


  /**
   * Returns the nth-editable index of the node matched by `locator`.
   * Used to build a TypeIntoNthRequest for the daemon.
   */
  private editableIndexOf(locator: Locator, step: number): number {
    const nodes = this.treeCache.query(locator.query)
    const node  = nodes[0]
    if (!node) throw new Error(
      `Batch step ${step}: element not found — ${describeQuery(locator.query)}`
    )
    const editables = this.treeCache.editableNodes()
    const index = editables.indexOf(node)
    if (index === -1) throw new Error(
      `Batch step ${step}: element is not editable — ${describeQuery(locator.query)}`
    )
    return index
  }

  /**
   * Returns the node_key of the first node matched by `locator`.
   * Used for daemon-side wait conditions.
   *
   * If the node is already in the snapshot, we return its full node_key (exact match).
   * If not (e.g. waiting for a node that appears after a batch action), we fall back
   * to the resourceId suffix — the daemon matches with endsWith so this still resolves
   * correctly once the node appears.
   */
   private nodeKeyOf(locator: Locator, step: number): string {
    const nodes = this.treeCache.query(locator.query)
    if (nodes[0]) return nodes[0].node_key || nodes[0].resource_id

    // Node not in snapshot yet — derive a synthetic wait key the daemon can match
    // against the live tree once the target screen appears.
    const q = locator.query
    if (q.resourceId)  return q.resourceId
    if (q.contentDesc) return `@desc:${q.contentDesc}`
    if (q.text)        return `@text:${q.text}`
    throw new Error(
      `Batch step ${step}: cannot derive wait key — node not found and query has no ` +
      `resourceId, contentDesc, or text to fall back on. ${describeQuery(q)}`
    )
  }
}

function describePending(p: PendingAction): string {
  switch (p.kind) {
    case 'tap':           return `tap(${p.x}, ${p.y})`
    case 'tap_loc':       return `tap(${describeQuery(p.locator.query)})`
    case 'long_press':    return `longPress(${p.x}, ${p.y})`
    case 'longpress_loc': return `longPress(${describeQuery(p.locator.query)})`
    case 'type_text':     return `typeText("${p.text}")`
    case 'type_into':     return `typeInto(${describeQuery(p.locator.query)}, "${p.text}")`
    case 'swipe':         return `swipe(${p.x1},${p.y1} → ${p.x2},${p.y2} ${p.ms}ms)`
    case 'go_back':       return `goBack()`
    case 'hide_keyboard': return `hideKeyboard()`
    case 'wait_visible':  return `waitVisible(${describeQuery(p.locator.query)}, ${p.timeout}ms)`
    case 'wait_hidden':   return `waitHidden(${describeQuery(p.locator.query)}, ${p.timeout}ms)`
    case 'delay':         return `delay(${p.ms}ms)`
  }
}
