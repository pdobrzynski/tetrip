import { envNumber } from './utils/env.js'

const DEFAULT_TIMEOUT = envNumber('MOBLIGHT_ACTION_TIMEOUT', 5000)

import { GrpcClient } from './transport/GrpcClient.js'
import type { BatchAction, InteractRequest } from './generated/device.js'
import { WaitCondition_Kind } from './generated/device.js'
import { TreeCache } from './state/TreeCache.js'
import { Waiter } from './state/Waiter.js'
import { Locator, ActionEvent, MASKED_TEXT, describeQuery, toQueryLocator } from './Locator.js'
import { callerStack, userError } from './utils/userError.js'
import { Diagnostics } from './diag/Diagnostics.js'
import { LOCATOR_NTH } from './internal.js'
import { AppFailureError } from './session/AppFailure.js'
import type { AccessibilityNode } from './state/StateDetector.js'

type PendingAction =
  | { kind: 'tap'; x: number; y: number }
  | { kind: 'tap_loc'; locator: Locator }
  | { kind: 'long_press'; x: number; y: number }
  | { kind: 'longpress_loc'; locator: Locator }
  | { kind: 'type_text'; text: string; secret: boolean }
  | { kind: 'type_into'; locator: Locator; text: string; secret: boolean }
  | { kind: 'swipe'; x1: number; y1: number; x2: number; y2: number; ms: number }
  | { kind: 'go_back' }
  | { kind: 'hide_keyboard' }
  | { kind: 'wait_visible'; locator: Locator; timeout: number }
  | { kind: 'wait_hidden'; locator: Locator; timeout: number }
  | { kind: 'delay'; ms: number }

export interface BatchResult {
  success: boolean
  failedAt: number
  error: string
  results: Array<{ success: boolean; error: string }>
}

/**
 * Queues multiple actions and sends them in a single gRPC round-trip.
 *
 * Locator steps are resolved by the daemon when each step runs, so a step can
 * target an element that an earlier step brings on screen. Bounds-only locators
 * are the exception: they resolve against the current snapshot at run() time.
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
    private readonly onAction?: (e: ActionEvent) => void
  ) {}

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
   * `secret` keeps the text out of traces; text for password fields always is.
   */
  typeText(text: string, { secret = false }: { secret?: boolean } = {}): this {
    this.pending.push({ kind: 'type_text', text, secret })
    return this
  }

  /** Type text into the element matched by a locator. Masking in traces works as for typeText(). */
  typeInto(locator: Locator, text: string, { secret = false }: { secret?: boolean } = {}): this {
    this.pending.push({ kind: 'type_into', locator, text, secret })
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

  /** Daemon polls until the matched node is visible, or timeout elapses. */
  waitVisible(locator: Locator, timeout = DEFAULT_TIMEOUT): this {
    this.pending.push({ kind: 'wait_visible', locator, timeout })
    return this
  }

  /** Daemon polls until the matched node is gone/hidden, or timeout elapses. */
  waitHidden(locator: Locator, timeout = DEFAULT_TIMEOUT): this {
    this.pending.push({ kind: 'wait_hidden', locator, timeout })
    return this
  }

  /** Daemon sleeps for the given number of milliseconds. */
  delay(ms: number): this {
    this.pending.push({ kind: 'delay', ms })
    return this
  }

  /**
   * Resolves all locators from the current snapshot and sends the full batch
   * in a single gRPC call. Throws if any action fails (error message includes
   * which step failed and why).
   */
  async run(options: { timeout?: number } = {}): Promise<BatchResult> {
    const perStepTimeout = options.timeout ?? DEFAULT_TIMEOUT
    const stack = callerStack()
    const startedAt = Date.now()

    if (this.onAction) {
      await this.treeCache.get()
      this.onAction({ action: 'batch', steps: this.pending.map((p) => describePending(p, this.isSecret(p))) })
    }

    // Mint a client-side batch_id so each BatchStep emission in this run is
    // grouped together in the viewer. Daemon-side BatchSteps will carry their
    // own id; the viewer pairs client→daemon batches by temporal proximity.
    const batchId = Diagnostics.enabled ? Diagnostics.nextBatchId() : ''

    const actions: BatchAction[] = []
    for (let i = 0; i < this.pending.length; i++) {
      const step = this.pending[i]!
      if (Diagnostics.enabled) {
        Diagnostics.emitBatchStep({ batch_id: batchId, index: i, kind: step.kind })
      }
      actions.push(await this.resolveStep(step, i, perStepTimeout, stack))
    }

    const raw = await this.grpc.batchActions({ actions })

    const result: BatchResult = {
      success: raw.success,
      failedAt: raw.failed_at,
      error: raw.error,
      results: raw.results,
    }

    if (!result.success) {
      const step = result.failedAt >= 0 ? ` at step ${result.failedAt}` : ''
      const failure = this.waiter.appFailureSince(startedAt)
      if (failure) {
        const err = new AppFailureError(failure, `batch${step}`)
        err.stack = `${err.message}\n${stack}`
        throw err
      }
      throw userError(`Batch failed${step}: ${result.error}`, stack)
    }

    return result
  }

  /**
   * Resolves a single pending action, retrying locator lookups with fresh
   * snapshots until `timeout` elapses. Coordinate/text actions resolve
   * immediately - they carry no element reference to wait for.
   */
  private async resolveStep(p: PendingAction, step: number, timeout: number, stack: string): Promise<BatchAction> {
    if (
      p.kind === 'tap' ||
      p.kind === 'long_press' ||
      p.kind === 'type_text' ||
      p.kind === 'swipe' ||
      p.kind === 'go_back' ||
      p.kind === 'hide_keyboard' ||
      p.kind === 'delay'
    ) {
      return this.resolve(p, step, stack)
    }

    const daemonSide = this.daemonStep(p, timeout)
    if (daemonSide) return daemonSide

    const deadline = Date.now() + timeout

    this.treeCache.invalidate()
    await this.treeCache.get()

    while (true) {
      try {
        return this.resolve(p, step, stack)
      } catch (e: unknown) {
        if (Date.now() >= deadline) throw e
        await this.waiter.nextChange(100)
      }
    }
  }

  private resolve(p: PendingAction, stepIndex: number, stack: string): BatchAction {
    switch (p.kind) {
      case 'tap': {
        return { tap: { x: p.x, y: p.y } }
      }
      case 'tap_loc': {
        const key = this.nodeKeyOf(p.locator, stepIndex, stack)
        return { tap_by_key: { node_key: key } }
      }
      case 'long_press': {
        return { long_press: { x: p.x, y: p.y } }
      }
      case 'longpress_loc': {
        const key = this.nodeKeyOf(p.locator, stepIndex, stack)
        return { long_press_by_key: { node_key: key } }
      }
      case 'type_text': {
        return { type_text: { text: p.text } }
      }
      case 'type_into': {
        const index = this.editableIndexOf(p.locator, stepIndex, stack)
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
        const key = this.nodeKeyOf(p.locator, stepIndex, stack)
        return {
          wait: {
            kind: WaitCondition_Kind.NODE_VISIBLE,
            node_key: key,
            query: undefined,
            timeout_ms: p.timeout,
            delay_ms: 0,
          },
        }
      }
      case 'wait_hidden': {
        const key = this.nodeKeyOf(p.locator, stepIndex, stack)
        return {
          wait: {
            kind: WaitCondition_Kind.NODE_HIDDEN,
            node_key: key,
            query: undefined,
            timeout_ms: p.timeout,
            delay_ms: 0,
          },
        }
      }
      case 'delay': {
        return {
          wait: { kind: WaitCondition_Kind.DELAY, delay_ms: p.ms, node_key: '', query: undefined, timeout_ms: 0 },
        }
      }
    }
  }

  /**
   * Returns the nth-editable index of the node matched by `locator`.
   * Used to build a TypeIntoNthRequest for the daemon.
   */
  private editableIndexOf(locator: Locator, step: number, stack: string): number {
    const node = this.match(locator)
    if (!node) throw userError(`Batch step ${step}: element not found - ${describeLocator(locator)}`, stack)
    const editables = this.treeCache.editableNodes()
    const index = editables.indexOf(node)
    if (index === -1)
      throw userError(`Batch step ${step}: element is not editable - ${describeLocator(locator)}`, stack)
    return index
  }

  /**
   * Returns the node_key of the node matched by `locator` (its `.nth()` match,
   * or the first match). Used for daemon-side wait conditions.
   *
   * If the node is already in the snapshot, we return its full node_key (exact match).
   * If not (e.g. waiting for a node that appears after a batch action), we fall back
   * to the resourceId suffix - the daemon matches with endsWith so this still resolves
   * correctly once the node appears. The daemon resolves such a key to the first
   * match, so there is no fallback for an `.nth()` locator.
   */
  private nodeKeyOf(locator: Locator, step: number, stack: string): string {
    const node = this.match(locator)
    if (node) return node.node_key || node.resource_id

    if (locator[LOCATOR_NTH] !== undefined) {
      throw userError(`Batch step ${step}: element not found - ${describeLocator(locator)}`, stack)
    }
    const q = locator.query
    if (q.resourceId) return q.resourceId
    if (q.contentDesc) return `@desc:${q.contentDesc}`
    if (q.text) return `@text:${q.text}`
    throw userError(
      `Batch step ${step}: cannot derive wait key - node not found and query has no ` +
        `resourceId, contentDesc, or text to fall back on. ${describeQuery(q)}`,
      stack
    )
  }

  /**
   * The step as the daemon resolves it when the step runs - by query, so earlier
   * steps that change the UI cannot leave it aiming at a stale node. Null for
   * locators the daemon cannot query (bounds); those resolve against the snapshot.
   */
  private daemonStep(p: PendingAction, timeout: number): BatchAction | null {
    if (!('locator' in p)) return null
    const query = toQueryLocator(p.locator.query, p.locator[LOCATOR_NTH])
    if (!query) return null

    // No idle wait after the action: steps run back-to-back, so a following
    // waitVisible can still catch a short-lived element (e.g. a spinner).
    const interact = (action: Partial<InteractRequest>): BatchAction => ({
      interact: {
        query,
        scroll_into_view: false,
        wait: { wait_for_idle: false, timeout_ms: timeout, quiet_window_ms: 0, conditions: [] },
        ...action,
      },
    })
    switch (p.kind) {
      case 'tap_loc':
        return interact({ tap: true })
      case 'longpress_loc':
        return interact({ long_press: true })
      case 'type_into':
        return interact({ type_text: p.text })
      case 'wait_visible':
        return {
          wait: { kind: WaitCondition_Kind.NODE_VISIBLE, query, node_key: '', timeout_ms: p.timeout, delay_ms: 0 },
        }
      case 'wait_hidden':
        return {
          wait: { kind: WaitCondition_Kind.NODE_HIDDEN, query, node_key: '', timeout_ms: p.timeout, delay_ms: 0 },
        }
    }
  }

  /** True when a step's text must not appear in traces: marked secret, or aimed at a password field. */
  private isSecret(p: PendingAction): boolean {
    if (p.kind === 'type_into') return p.secret || this.match(p.locator)?.password === true
    if (p.kind === 'type_text') return p.secret || this.treeCache.query({}).some((n) => n.focused && n.password)
    return false
  }

  /** The node `locator` targets in the current snapshot: its `.nth()` match, or the first match. */
  private match(locator: Locator): AccessibilityNode | undefined {
    const nodes = this.treeCache.query(locator.query)
    return nodes[locator[LOCATOR_NTH] ?? 0]
  }
}

function describeLocator(locator: Locator): string {
  const nth = locator[LOCATOR_NTH]
  return nth === undefined ? describeQuery(locator.query) : `${describeQuery(locator.query)}.nth(${nth})`
}

function describePending(p: PendingAction, secret: boolean): string {
  switch (p.kind) {
    case 'tap':
      return `tap(${p.x}, ${p.y})`
    case 'tap_loc':
      return `tap(${describeLocator(p.locator)})`
    case 'long_press':
      return `longPress(${p.x}, ${p.y})`
    case 'longpress_loc':
      return `longPress(${describeLocator(p.locator)})`
    case 'type_text':
      return `typeText("${secret ? MASKED_TEXT : p.text}")`
    case 'type_into':
      return `typeInto(${describeLocator(p.locator)}, "${secret ? MASKED_TEXT : p.text}")`
    case 'swipe':
      return `swipe(${p.x1},${p.y1} → ${p.x2},${p.y2} ${p.ms}ms)`
    case 'go_back':
      return `goBack()`
    case 'hide_keyboard':
      return `hideKeyboard()`
    case 'wait_visible':
      return `waitVisible(${describeLocator(p.locator)}, ${p.timeout}ms)`
    case 'wait_hidden':
      return `waitHidden(${describeLocator(p.locator)}, ${p.timeout}ms)`
    case 'delay':
      return `delay(${p.ms}ms)`
  }
}
