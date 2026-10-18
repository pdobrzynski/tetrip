import { envNumber, green, red } from './utils/env.js'

const DEFAULT_TIMEOUT = envNumber('MOBLIGHT_ACTION_TIMEOUT', 5000)

import { Waiter } from './state/Waiter.js'
import { TreeCache } from './state/TreeCache.js'
import { GrpcClient, QueryLocator } from './transport/GrpcClient.js'
import { AccessibilityNode } from './state/StateDetector.js'
import { callerStack, userError as actionError } from './utils/userError.js'
import { Diagnostics } from './diag/Diagnostics.js'
import { AppFailureError } from './session/AppFailure.js'
import { LOCATOR_NTH, RECORD_ACTION, WAIT_FOR_NODE } from './internal.js'

export type ActionEvent =
  | { action: 'tap'; target: string; scrollIntoView?: boolean; durationMs?: number }
  | { action: 'type'; target: string; text: string; scrollIntoView?: boolean; durationMs?: number }
  | { action: 'clearText'; target: string; scrollIntoView?: boolean; durationMs?: number }
  | { action: 'longPress'; target: string; scrollIntoView?: boolean; durationMs?: number }
  | { action: 'dragTo'; from: string; to: string; durationMs?: number }
  | { action: 'swipe'; target: string; direction: string; durationMs?: number }
  | { action: 'scroll'; target: string; direction: string; durationMs?: number }
  | { action: 'goBack'; durationMs?: number }
  | { action: 'batch'; steps: string[] }
  | { action: 'assert'; assertion: string; target: string; result: 'pass' | 'fail' }
  | {
      action: 'visualAssert'
      name: string
      result: 'pass' | 'fail'
      numDiff?: number
      diffPct?: string
      diffDataUrl?: string
    }

export type BoundsQuery =
  | { left: number; top: number; right: number; bottom: number; tolerance?: number }
  | { left: number; top: number; width: number; height: number; tolerance?: number }

export function normaliseBounds(q: BoundsQuery): {
  left: number
  top: number
  right: number
  bottom: number
  tolerance: number
} {
  const tolerance = q.tolerance ?? 0
  if ('right' in q) return { left: q.left, top: q.top, right: q.right, bottom: q.bottom, tolerance }
  return { left: q.left, top: q.top, right: q.left + q.width, bottom: q.top + q.height, tolerance }
}

export interface LocatorQuery {
  /** Exact match on node.text (visible label) */
  text?: string
  /** Exact match on node.content_desc */
  contentDesc?: string
  /** Suffix match on node.resource_id - works with Compose testTag values */
  resourceId?: string
  /** Partial case-insensitive match on node.class_name */
  className?: string
  /** Match by screen bounds. Supports optional tolerance in pixels. */
  bounds?: BoundsQuery
}

/** Stable, user-facing attribute names readable via {@link Locator.getAttribute}. */
export interface NodeAttributes {
  text: string
  contentDesc: string
  resourceId: string
  className: string
  bounds: { left: number; top: number; right: number; bottom: number }
  enabled: boolean
  visible: boolean
  checked: boolean
  editable: boolean
  clickable: boolean
  focused: boolean
  scrollable: boolean
  hint: string | undefined
  packageName: string | undefined
  selected: boolean | undefined
  focusable: boolean | undefined
  checkable: boolean | undefined
  longClickable: boolean | undefined
  password: boolean | undefined
  roleDescription: string | undefined
}

function readAttribute<K extends keyof NodeAttributes>(
  node: AccessibilityNode,
  name: K
): NodeAttributes[K] | undefined {
  switch (name) {
    case 'text':
      return node.text as NodeAttributes[K]
    case 'contentDesc':
      return node.content_desc as NodeAttributes[K]
    case 'resourceId':
      return node.resource_id as NodeAttributes[K]
    case 'className':
      return node.class_name as NodeAttributes[K]
    case 'bounds':
      return node.bounds as NodeAttributes[K]
    case 'enabled':
      return node.enabled as NodeAttributes[K]
    case 'visible':
      return node.visible as NodeAttributes[K]
    case 'checked':
      return node.checked as NodeAttributes[K]
    case 'editable':
      return node.editable as NodeAttributes[K]
    case 'clickable':
      return node.clickable as NodeAttributes[K]
    case 'focused':
      return node.focused as NodeAttributes[K]
    case 'scrollable':
      return node.scrollable as NodeAttributes[K]
    case 'hint':
      return node.hint as NodeAttributes[K]
    case 'packageName':
      return node.package_name as NodeAttributes[K]
    case 'selected':
      return node.selected as NodeAttributes[K]
    case 'focusable':
      return node.focusable as NodeAttributes[K]
    case 'checkable':
      return node.checkable as NodeAttributes[K]
    case 'longClickable':
      return node.long_clickable as NodeAttributes[K]
    case 'password':
      return node.password as NodeAttributes[K]
    case 'roleDescription':
      return node.role_description as NodeAttributes[K]
  }
}

export type ElementState = 'attached' | 'detached' | 'visible' | 'hidden'

export interface WaitForOptions {
  state?: ElementState
  timeout?: number
}

export type ActionCheck =
  | 'attached' // node exists in the tree
  | 'visible' // node.visible  (isVisibleToUser)
  | 'enabled' // node.enabled  (isEnabled)
  | 'editable' // node.editable (isEditable)
  | 'clickable' // node.clickable
  | 'focused' // node.focused

const CHECK_FN: Record<ActionCheck, (node: AccessibilityNode | undefined) => boolean> = {
  attached: (node) => node !== undefined,
  visible: (node) => node !== undefined && node.visible,
  enabled: (node) => node !== undefined && node.enabled,
  editable: (node) => node !== undefined && node.editable,
  clickable: (node) => node !== undefined && node.clickable,
  focused: (node) => node !== undefined && node.focused,
}

export interface ActionOptions {
  /** Timeout in ms. Default: 5000. */
  timeout?: number
  /**
   * Scroll the target's container (or, if the target is not in the tree yet, the
   * largest list on screen) until the target is visible - forward first, then back.
   * Has no effect on bounds locators. Default: false.
   */
  scrollIntoView?: boolean
}

export interface TypeOptions extends ActionOptions {
  /** Keep the text out of traces. Text typed into password fields is always kept out. */
  secret?: boolean
}

/** Shown in traces in place of text typed into password fields or with `secret: true`. */
export const MASKED_TEXT = '••••••'

export class Locator {
  constructor(
    readonly query: LocatorQuery,
    private readonly waiter: Waiter,
    private readonly treeCache: TreeCache,
    private readonly grpc: GrpcClient,
    private readonly nthIndex?: number,
    private readonly onAction?: (e: ActionEvent) => void
  ) {}

  /** @internal - used by `expect(...)` to emit synthesized assertion events into the trace. */
  [RECORD_ACTION](e: ActionEvent): void {
    this.onAction?.(e)
  }

  /** @internal - the `.nth()` index, read by `BatchBuilder` when resolving steps. */
  get [LOCATOR_NTH](): number | undefined {
    return this.nthIndex
  }

  private resolveNode(): AccessibilityNode | undefined {
    const all = this.treeCache.query(this.query)
    return this.nthIndex === undefined ? all[0] : all[this.nthIndex]
  }

  /** `text` as it may appear in a trace. */
  private traceText(text: string, secret?: boolean): string {
    return secret || this.resolveNode()?.password ? MASKED_TEXT : text
  }

  private emitResolved(matched: boolean, startedAtNs: number): void {
    if (!Diagnostics.enabled) return
    Diagnostics.emitLocatorResolved({
      query: describeQuery(this.query),
      matched,
      duration_ns: Diagnostics.monoNs() - startedAtNs,
      tree_version: (this.treeCache as { version?: number }).version ?? 0,
    })
  }

  /**
   * Returns a new Locator with additional query constraints (AND semantics).
   *
   * @example
   * device.locator({ className: 'Button' }).filter({ text: 'Submit' })
   */
  filter(criteria: LocatorQuery): Locator {
    return new Locator(
      { ...this.query, ...criteria },
      this.waiter,
      this.treeCache,
      this.grpc,
      this.nthIndex,
      this.onAction
    )
  }

  /**
   * Returns a new Locator targeting only the nth match (0-indexed).
   *
   * @example
   * await device.locator({ className: 'CheckBox' }).nth(1).tap()
   */
  nth(n: number): Locator {
    return new Locator(this.query, this.waiter, this.treeCache, this.grpc, n, this.onAction)
  }

  first(): Locator {
    return this.nth(0)
  }

  async last(): Promise<Locator> {
    const n = await this.count()
    if (n === 0) throw new Error(`last(): ${describeQuery(this.query)} - no elements found`)
    return this.nth(n - 1)
  }

  /** Snapshot: count of nodes currently matching this locator's query. */
  async count(): Promise<number> {
    const t0 = Diagnostics.enabled ? Diagnostics.monoNs() : 0
    await this.treeCache.get()
    const n = this.treeCache.query(this.query).length
    this.emitResolved(n > 0, t0)
    return n
  }

  /**
   * Snapshot: all matching nodes as individual Locators.
   *
   * @example
   * const checkboxes = await device.locator({ className: 'CheckBox' }).all()
   * for (const cb of checkboxes) await cb.tap()
   */
  async all(): Promise<Locator[]> {
    const n = await this.count()
    return Array.from({ length: n }, (_, i) => this.nth(i))
  }

  waitFor({ state = 'visible', timeout = DEFAULT_TIMEOUT }: WaitForOptions = {}): Promise<void> {
    const stack = callerStack()
    return this.waiter.waitUntil(
      (_tree) => {
        const node = this.resolveNode()
        switch (state) {
          case 'attached':
            return node !== undefined
          case 'detached':
            return node === undefined
          case 'visible':
            return node !== undefined && node.visible
          case 'hidden':
            return node === undefined || !node.visible
        }
      },
      timeout,
      `${describeQuery(this.query)}.waitFor({ state: '${state}' })`,
      stack
    )
  }

  /**
   * Clicks an element.
   */
  async tap(options: ActionOptions = {}): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    const timeout = options.timeout ?? DEFAULT_TIMEOUT
    const ql = toQueryLocator(this.query, this.nthIndex)
    if (ql) {
      await this.assertUnique('tap', stack)
      const res = await this.grpc.interact({
        query: ql,
        tap: true,
        scroll_into_view: options.scrollIntoView ?? false,
        wait: { timeout_ms: timeout, quiet_window_ms: 0, conditions: [] },
      })
      if (!res.success)
        throw (
          this.appFailureSince(startedAt, stack) ??
          actionError(`tap(): ${describeQuery(this.query)} - ${res.error}`, stack)
        )
      this.onAction?.({
        action: 'tap',
        target: describeQuery(this.query),
        ...(options.scrollIntoView && { scrollIntoView: true }),
        durationMs: deviceDuration(res),
      })
      return
    }
    const node = await this.waitForActionable(['attached', 'visible', 'enabled'], timeout)
    const res = await this.grpc.tap({
      x: (node.bounds.left + node.bounds.right) / 2,
      y: (node.bounds.top + node.bounds.bottom) / 2,
    })
    if (!res.success)
      throw (
        this.appFailureSince(startedAt, stack) ??
        actionError(`tap(): ${describeQuery(this.query)} - ${res.error || 'tap was not delivered'}`, stack)
      )
    this.onAction?.({
      action: 'tap',
      target: describeQuery(this.query),
      ...(options.scrollIntoView && { scrollIntoView: true }),
      durationMs: deviceDuration(res),
    })
  }

  /**
   * Types text into editable element.
   */
  async type(text: string, options: TypeOptions = {}): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    const timeout = options.timeout ?? DEFAULT_TIMEOUT
    const ql = toQueryLocator(this.query, this.nthIndex)
    if (ql) {
      await this.assertUnique('type', stack)
      const res = await this.grpc.interact({
        query: ql,
        type_text: text,
        scroll_into_view: options.scrollIntoView ?? false,
        wait: { timeout_ms: timeout, quiet_window_ms: 0, conditions: [] },
      })
      if (!res.success)
        throw (
          this.appFailureSince(startedAt, stack) ??
          actionError(`type(): ${describeQuery(this.query)} - ${res.error}`, stack)
        )
      this.onAction?.({
        action: 'type',
        target: describeQuery(this.query),
        text: this.traceText(text, options.secret),
        ...(options.scrollIntoView && { scrollIntoView: true }),
        durationMs: deviceDuration(res),
      })
      return
    }
    await this.waitForActionable(['attached', 'visible', 'enabled', 'editable'], timeout)
    const target = this.resolveNode()
    if (!target)
      throw (
        this.appFailureSince(startedAt, stack) ?? actionError(`type(): ${describeQuery(this.query)} - not found`, stack)
      )
    if (!target.node_key)
      throw (
        this.appFailureSince(startedAt, stack) ??
        actionError(`type(): ${describeQuery(this.query)} - node has no key`, stack)
      )
    const res = await this.grpc.interact({
      node_key: target.node_key,
      type_text: text,
      scroll_into_view: false,
      wait: undefined,
    })
    if (!res.success)
      throw (
        this.appFailureSince(startedAt, stack) ??
        actionError(`type(): ${describeQuery(this.query)} - ${res.error}`, stack)
      )
    this.onAction?.({
      action: 'type',
      target: describeQuery(this.query),
      text: this.traceText(text, options.secret),
      ...(options.scrollIntoView && { scrollIntoView: true }),
      durationMs: deviceDuration(res),
    })
  }

  async longPress(options: ActionOptions = {}): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    const timeout = options.timeout ?? DEFAULT_TIMEOUT
    const ql = toQueryLocator(this.query, this.nthIndex)
    if (ql) {
      await this.assertUnique('longPress', stack)
      const res = await this.grpc.interact({
        query: ql,
        long_press: true,
        scroll_into_view: options.scrollIntoView ?? false,
        wait: { timeout_ms: timeout, quiet_window_ms: 0, conditions: [] },
      })
      if (!res.success)
        throw (
          this.appFailureSince(startedAt, stack) ??
          actionError(`longPress(): ${describeQuery(this.query)} - ${res.error}`, stack)
        )
      this.onAction?.({
        action: 'longPress',
        target: describeQuery(this.query),
        ...(options.scrollIntoView && { scrollIntoView: true }),
        durationMs: deviceDuration(res),
      })
      return
    }
    const node = await this.waitForActionable(['attached', 'visible', 'enabled'], timeout)
    const res = await this.grpc.longPress({
      x: (node.bounds.left + node.bounds.right) / 2,
      y: (node.bounds.top + node.bounds.bottom) / 2,
    })
    if (!res.success) {
      throw (
        this.appFailureSince(startedAt, stack) ??
        actionError(`longPress(): ${describeQuery(this.query)} - ${res.error || 'long press was not delivered'}`, stack)
      )
    }
    this.onAction?.({
      action: 'longPress',
      target: describeQuery(this.query),
      ...(options.scrollIntoView && { scrollIntoView: true }),
      durationMs: deviceDuration(res),
    })
  }

  /**
   * Drags this element to another locator or absolute bounds.
   *
   * @example
   * await card.dragTo(dropZone)
   * await card.dragTo({ left: 100, top: 400, width: 80, height: 80 })
   */
  async dragTo(target: Locator | BoundsQuery, options: ActionOptions & { duration?: number } = {}): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    const node = await this.waitForActionable(['attached', 'visible'], options.timeout ?? DEFAULT_TIMEOUT)
    const x1 = (node.bounds.left + node.bounds.right) / 2
    const y1 = (node.bounds.top + node.bounds.bottom) / 2

    let x2: number, y2: number
    if (target instanceof Locator) {
      const targetNode = target.resolveNode()
      if (!targetNode)
        throw (
          this.appFailureSince(startedAt, stack) ??
          actionError(`dragTo(): target ${describeQuery(target.query)} - not found`, stack)
        )
      x2 = (targetNode.bounds.left + targetNode.bounds.right) / 2
      y2 = (targetNode.bounds.top + targetNode.bounds.bottom) / 2
    } else {
      const nb = normaliseBounds(target)
      x2 = (nb.left + nb.right) / 2
      y2 = (nb.top + nb.bottom) / 2
    }

    const res = await this.grpc.swipe({ x1, y1, x2, y2, ms: options.duration ?? 1000 })
    if (!res.success)
      throw (
        this.appFailureSince(startedAt, stack) ??
        actionError(`dragTo(): ${describeQuery(this.query)} - ${res.error || 'drag was not delivered'}`, stack)
      )
    this.onAction?.({
      action: 'dragTo',
      from: describeQuery(this.query),
      to: target instanceof Locator ? describeQuery(target.query) : '(bounds)',
      durationMs: deviceDuration(res),
    })
  }

  /**
   * Scrolls this element in the given finger direction.
   * `direction: 'down'` means the finger moves down (content scrolls up).
   *
   * @example
   * await device.getById('list_items').scroll({ direction: 'down' })
   * await device.getById('list_items').scroll({ direction: 'up', distance: 500 })
   */
  async scroll(
    options: { direction: 'up' | 'down' | 'left' | 'right'; distance?: number } & ActionOptions = { direction: 'down' }
  ): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    const timeout = options.timeout ?? DEFAULT_TIMEOUT
    const ql = toQueryLocator(this.query, this.nthIndex)
    if (ql) {
      await this.assertUnique('scroll', stack)
      const res = await this.grpc.interact({
        query: ql,
        swipe_finger: {
          direction: options.direction,
          ...(options.distance !== undefined && { distance_px: options.distance }),
        },
        scroll_into_view: false,
        wait: { timeout_ms: timeout, quiet_window_ms: 0, conditions: [] },
      })
      if (!res.success)
        throw (
          this.appFailureSince(startedAt, stack) ??
          actionError(`scroll(): ${describeQuery(this.query)} - ${res.error}`, stack)
        )
      this.onAction?.({
        action: 'scroll',
        target: describeQuery(this.query),
        direction: options.direction,
        durationMs: deviceDuration(res),
      })
      return
    }
    const node = await this.waitForActionable(['attached', 'visible'], timeout)
    if (!(await this.scrollNode(node, options.direction, options.distance)))
      throw (
        this.appFailureSince(startedAt, stack) ??
        actionError(`scroll(): ${describeQuery(this.query)} - scroll was not delivered`, stack)
      )
    this.onAction?.({ action: 'scroll', target: describeQuery(this.query), direction: options.direction })
  }

  /**
   * Swipes from this element's center in the given direction.
   * `direction` is the finger direction.
   *
   * @example
   * await device.getById('swipeable_item_0').swipe('left')
   * await device.getById('container').swipe('down', { distance: 300 })
   */
  async swipe(
    direction: 'up' | 'down' | 'left' | 'right',
    options: ActionOptions & { distance?: number } = {}
  ): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    const timeout = options.timeout ?? DEFAULT_TIMEOUT
    const ql = toQueryLocator(this.query, this.nthIndex)
    if (ql) {
      await this.assertUnique('swipe', stack)
      const res = await this.grpc.interact({
        query: ql,
        swipe_finger: { direction, ...(options.distance !== undefined && { distance_px: options.distance }) },
        scroll_into_view: false,
        wait: { timeout_ms: timeout, quiet_window_ms: 0, conditions: [] },
      })
      if (!res.success)
        throw (
          this.appFailureSince(startedAt, stack) ??
          actionError(`swipe(): ${describeQuery(this.query)} - ${res.error}`, stack)
        )
      this.onAction?.({
        action: 'swipe',
        target: describeQuery(this.query),
        direction,
        durationMs: deviceDuration(res),
      })
      return
    }
    const node = await this.waitForActionable(['attached', 'visible'], timeout)
    const cx = (node.bounds.left + node.bounds.right) / 2
    const cy = (node.bounds.top + node.bounds.bottom) / 2
    const dist = options.distance ?? 300
    let x2 = cx,
      y2 = cy
    switch (direction) {
      case 'up':
        y2 = cy - dist
        break
      case 'down':
        y2 = cy + dist
        break
      case 'left':
        x2 = cx - dist
        break
      case 'right':
        x2 = cx + dist
        break
    }
    const res = await this.grpc.swipe({ x1: cx, y1: cy, x2, y2, ms: 300 })
    if (!res.success)
      throw (
        this.appFailureSince(startedAt, stack) ??
        actionError(`swipe(): ${describeQuery(this.query)} - ${res.error || 'swipe was not delivered'}`, stack)
      )
    this.onAction?.({ action: 'swipe', target: describeQuery(this.query), direction, durationMs: deviceDuration(res) })
  }

  /** Returns the node's text or content_desc, or undefined if not found. */
  async getText(): Promise<string | undefined> {
    const t0 = Diagnostics.enabled ? Diagnostics.monoNs() : 0
    await this.treeCache.get()
    const node = this.resolveNode()
    this.emitResolved(!!node, t0)
    return node?.text || node?.content_desc || undefined
  }

  /** Snapshot: true if the element exists and is checked. No retrying. */
  async isChecked(): Promise<boolean> {
    const t0 = Diagnostics.enabled ? Diagnostics.monoNs() : 0
    await this.treeCache.get()
    const node = this.resolveNode()
    this.emitResolved(!!node, t0)
    return node?.checked ?? false
  }

  /** Snapshot: true if the element exists and is visible. No retrying. */
  async isVisible(): Promise<boolean> {
    const t0 = Diagnostics.enabled ? Diagnostics.monoNs() : 0
    await this.treeCache.get()
    const node = this.resolveNode()
    this.emitResolved(!!node, t0)
    return CHECK_FN.visible(node)
  }

  /** Snapshot: true if the element exists and is enabled. No retrying. */
  async isEnabled(): Promise<boolean> {
    const t0 = Diagnostics.enabled ? Diagnostics.monoNs() : 0
    await this.treeCache.get()
    const node = this.resolveNode()
    this.emitResolved(!!node, t0)
    return CHECK_FN.enabled(node)
  }

  /** Snapshot: true if the element exists and is editable. No retrying. */
  async isEditable(): Promise<boolean> {
    const t0 = Diagnostics.enabled ? Diagnostics.monoNs() : 0
    await this.treeCache.get()
    const node = this.resolveNode()
    this.emitResolved(!!node, t0)
    return CHECK_FN.editable(node)
  }

  /** Snapshot: true if the element exists and is clickable. No retrying. */
  async isClickable(): Promise<boolean> {
    const t0 = Diagnostics.enabled ? Diagnostics.monoNs() : 0
    await this.treeCache.get()
    const node = this.resolveNode()
    this.emitResolved(!!node, t0)
    return CHECK_FN.clickable(node)
  }

  /**
   * Returns the value of a named element attribute.
   *
   * @example
   * const rect = await locator.getAttribute('bounds')
   * const id   = await locator.getAttribute('resourceId')
   */
  async getAttribute<K extends keyof NodeAttributes>(name: K): Promise<NodeAttributes[K] | undefined> {
    await this.treeCache.get()
    const node = this.resolveNode()
    if (!node) return undefined
    return readAttribute(node, name)
  }

  /** Clears an editable field via ACTION_SET_TEXT. */
  async clearText(options: ActionOptions = {}): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    const timeout = options.timeout ?? DEFAULT_TIMEOUT
    const ql = toQueryLocator(this.query, this.nthIndex)
    if (ql) {
      await this.assertUnique('clearText', stack)
      const res = await this.grpc.interact({
        query: ql,
        clear_text: true,
        scroll_into_view: options.scrollIntoView ?? false,
        wait: { timeout_ms: timeout, quiet_window_ms: 0, conditions: [] },
      })
      if (!res.success)
        throw (
          this.appFailureSince(startedAt, stack) ??
          actionError(`clearText(): ${describeQuery(this.query)} - ${res.error}`, stack)
        )
      this.onAction?.({
        action: 'clearText',
        target: describeQuery(this.query),
        ...(options.scrollIntoView && { scrollIntoView: true }),
        durationMs: deviceDuration(res),
      })
      return
    }
    await this.waitForActionable(['attached', 'visible', 'enabled', 'editable'], timeout)
    const target = this.resolveNode()
    if (!target)
      throw (
        this.appFailureSince(startedAt, stack) ??
        actionError(`clearText(): ${describeQuery(this.query)} - not found`, stack)
      )
    const res = await this.grpc.interact({
      node_key: target.node_key,
      clear_text: true,
      scroll_into_view: false,
      wait: undefined,
    })
    if (!res.success)
      throw (
        this.appFailureSince(startedAt, stack) ??
        actionError(`clearText(): ${describeQuery(this.query)} - ${res.error}`, stack)
      )
    this.onAction?.({
      action: 'clearText',
      target: describeQuery(this.query),
      ...(options.scrollIntoView && { scrollIntoView: true }),
      durationMs: deviceDuration(res),
    })
  }

  /** The crash / ANR of the app under test since `startedAt`, as the error to throw instead. */
  private appFailureSince(startedAt: number, stack: string): Error | undefined {
    const failure = this.waiter.appFailureSince(startedAt)
    if (!failure) return undefined
    const err = new AppFailureError(failure, describeQuery(this.query))
    err.stack = `${err.message}
${stack}`
    return err
  }

  private async assertUnique(action: string, stack: string): Promise<void> {
    if (this.nthIndex !== undefined) return
    await this.treeCache.get()
    const count = this.treeCache.query(this.query).length
    if (count > 1) {
      throw actionError(
        `${action}(): ${describeQuery(this.query)} - matched ${count} elements, use .nth() or .filter() to target one`,
        stack
      )
    }
  }

  /** @internal - used by `expect(...)` retry helpers to wait for a per-node predicate. */
  [WAIT_FOR_NODE](
    predicate: (node: AccessibilityNode | undefined) => boolean,
    timeout: number,
    label: string,
    stack?: string
  ): Promise<void> {
    return this.waiter.waitUntil((_tree) => predicate(this.resolveNode()), timeout, label, stack)
  }

  private async waitForActionable(checks: ActionCheck[], timeout: number): Promise<AccessibilityNode> {
    const deadline = Date.now() + timeout

    const waitId = Diagnostics.enabled ? Diagnostics.nextWaitId() : ''
    const waitT0 = Diagnostics.enabled ? Diagnostics.monoNs() : 0
    if (Diagnostics.enabled) {
      Diagnostics.emitWaitStarted({
        wait_id: waitId,
        kind: 'client_actionable',
        target: describeQuery(this.query),
        timeout_ms: timeout,
      })
    }

    while (true) {
      const iterStartedAt = Diagnostics.enabled ? Diagnostics.monoNs() : 0
      await this.treeCache.get()

      const node = this.resolveNode()
      const results = checks.map((check) => ({ check, passed: CHECK_FN[check](node) }))
      const allPassed = results.every((r) => r.passed)

      if (Diagnostics.enabled) this.emitResolved(allPassed, iterStartedAt)

      if (allPassed) {
        if (Diagnostics.enabled) {
          Diagnostics.emitWaitResolved({
            wait_id: waitId,
            success: true,
            reason: 'matched',
            duration_ns: Diagnostics.monoNs() - waitT0,
          })
        }
        return node!
      }

      if (Date.now() >= deadline) {
        if (Diagnostics.enabled) {
          Diagnostics.emitWaitResolved({
            wait_id: waitId,
            success: false,
            reason: 'timeout',
            duration_ns: Diagnostics.monoNs() - waitT0,
          })
        }
        const lines = results.map((r) => `  ${r.passed ? green(r.check) : red(r.check)}`).join('\n')
        const err = new Error(`${describeQuery(this.query)} not actionable after ${timeout}ms\n${lines}`)
        Error.captureStackTrace(err, this.waitForActionable)
        throw err
      }

      await this.waiter.nextChange(100)
    }
  }

  private async scrollNode(
    node: AccessibilityNode,
    direction: 'up' | 'down' | 'left' | 'right',
    distance?: number
  ): Promise<boolean> {
    const cx = (node.bounds.left + node.bounds.right) / 2
    const cy = (node.bounds.top + node.bounds.bottom) / 2
    const defaultDist =
      direction === 'up' || direction === 'down'
        ? (node.bounds.bottom - node.bounds.top) * 0.6
        : (node.bounds.right - node.bounds.left) * 0.6
    const dist = distance ?? defaultDist

    let x2 = cx,
      y2 = cy
    switch (direction) {
      case 'down':
        y2 = cy + dist
        break
      case 'up':
        y2 = cy - dist
        break
      case 'right':
        x2 = cx + dist
        break
      case 'left':
        x2 = cx - dist
        break
    }

    return (await this.grpc.swipe({ x1: cx, y1: cy, x2, y2, ms: 400 })).success
  }
}

export { callerStack } from './utils/userError.js'

function deviceDuration(res: { started_at?: number; finished_at?: number }): number | undefined {
  const s = res.started_at
  const f = res.finished_at
  return !s || !f ? undefined : f - s
}

/** The daemon-side form of a locator, or null when it can only be resolved on the client (bounds). */
export function toQueryLocator(q: LocatorQuery, nthIndex?: number): QueryLocator | null {
  if (q.bounds !== undefined) return null
  return {
    ...(nthIndex !== undefined && { index: nthIndex }),
    ...(q.resourceId !== undefined && { resource_id: q.resourceId }),
    ...(q.text !== undefined && { text: q.text }),
    ...(q.contentDesc !== undefined && { content_desc: q.contentDesc }),
    ...(q.className !== undefined && { class_name: q.className }),
  }
}

export function describeQuery(query: LocatorQuery): string {
  const parts: string[] = []
  if (query.text !== undefined) parts.push(`text: '${query.text}'`)
  if (query.contentDesc !== undefined) parts.push(`contentDesc: '${query.contentDesc}'`)
  if (query.resourceId !== undefined) parts.push(`resourceId: '${query.resourceId}'`)
  if (query.className !== undefined) parts.push(`className: '${query.className}'`)
  if (query.bounds !== undefined) {
    const { left, top, right, bottom, tolerance } = normaliseBounds(query.bounds)
    const t = tolerance > 0 ? ` ±${tolerance}px` : ''
    parts.push(`bounds: (${left},${top})→(${right},${bottom})${t}`)
  }
  return `locator({ ${parts.join(', ')} })`
}
