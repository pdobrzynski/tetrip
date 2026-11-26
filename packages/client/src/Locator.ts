import { envNumber, green, red } from './utils/env.js'

const DEFAULT_TIMEOUT = envNumber('TETRIP_ACTION_TIMEOUT', 5000)

import { Waiter } from './state/Waiter.js'
import { TreeCache } from './state/TreeCache.js'
import { GrpcClient, QueryLocator } from './transport/GrpcClient.js'
import { AccessibilityNode } from './state/StateDetector.js'
import { callerStack, userError as actionError } from './utils/userError.js'
import { Diagnostics } from './diag/Diagnostics.js'
import { AppFailureError } from './session/AppFailure.js'
import { LOCATOR_DAEMON_QUERY, LOCATOR_NODE, LOCATOR_NTH, RECORD_ACTION, WAIT_FOR_NODE } from './internal.js'
import { escape, shortId, suggestLocators } from './state/locatorSuggest.js'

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
  /** Exact match on node.text (visible label), or on an input field's hint */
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
  /** Add the text after what the field holds instead of replacing it. */
  append?: boolean
  /**
   * Type key by key, this many ms apart, as on a hardware keyboard - so the app
   * sees every change (debounce, search-as-you-type). Without it the text is
   * set in one step.
   */
  keyDelayMs?: number
}

/** Shown in traces in place of text typed into password fields or with `secret: true`. */
export const MASKED_TEXT = '••••••'

/** Narrows where a locator looks. */
interface LocatorScope {
  /** Only elements inside this locator's match. */
  parent?: Locator
  /** Only elements that contain a match of each of these. */
  has?: Locator[]
}

/** Tree path of a node: the part of its key after the last ':' (e.g. "w12/3/1"). */
function pathOf(node: AccessibilityNode): string {
  return node.node_key.slice(node.node_key.lastIndexOf(':') + 1)
}

function isInside(node: AccessibilityNode, ancestor: AccessibilityNode): boolean {
  return pathOf(node).startsWith(pathOf(ancestor) + '/')
}

export class Locator {
  constructor(
    readonly query: LocatorQuery,
    private readonly waiter: Waiter,
    private readonly treeCache: TreeCache,
    private readonly grpc: GrpcClient,
    private readonly nthIndex?: number,
    private readonly onAction?: (e: ActionEvent) => void,
    private readonly scope: LocatorScope = {}
  ) {}

  /** Human-readable form used in errors and traces, including the scope. */
  get description(): string {
    let d = describeQuery(this.query)
    for (const has of this.scope.has ?? []) d += `.filter({ has: ${has.description} })`
    if (this.scope.parent) {
      const parent = this.scope.parent
      const nth = parent.nthIndex === undefined ? '' : `.nth(${parent.nthIndex})`
      d = `${parent.description}${nth} >> ${d}`
    }
    return d
  }

  private get scoped(): boolean {
    return this.scope.parent !== undefined || (this.scope.has?.length ?? 0) > 0
  }

  /**
   * The query the daemon resolves for actions, or null when the locator is
   * resolved on the client: bounds and scoped locators (the daemon has no
   * notion of an element inside another).
   */
  private daemonQuery(): QueryLocator | null {
    return this.scoped ? null : toQueryLocator(this.query, this.nthIndex)
  }

  /** Every node this locator matches in the current snapshot, in tree order, ignoring `.nth()`. */
  private matches(): AccessibilityNode[] {
    let nodes = this.treeCache.query(this.query)
    if (this.scope.parent) {
      const roots = this.scope.parent.selected()
      nodes = nodes.filter((n) => roots.some((root) => isInside(n, root)))
    }
    for (const has of this.scope.has ?? []) {
      const inner = has.selected()
      nodes = nodes.filter((n) => inner.some((child) => isInside(child, n)))
    }
    return nodes
  }

  /** The matches `.nth()` selects: its one node, or all of them without `.nth()`. */
  private selected(): AccessibilityNode[] {
    const all = this.matches()
    if (this.nthIndex === undefined) return all
    const node = all[this.nthIndex]
    return node ? [node] : []
  }

  /** @internal - used by `expect(...)` to emit synthesized assertion events into the trace. */
  [RECORD_ACTION](e: ActionEvent): void {
    this.onAction?.(e)
  }

  /** @internal - the `.nth()` index, read by `BatchBuilder` when resolving steps. */
  get [LOCATOR_NTH](): number | undefined {
    return this.nthIndex
  }

  /** @internal - the node this locator targets in the current snapshot, read by `BatchBuilder`. */
  [LOCATOR_NODE](): AccessibilityNode | undefined {
    return this.resolveNode()
  }

  /** @internal - see daemonQuery(); read by `BatchBuilder`. */
  [LOCATOR_DAEMON_QUERY](): QueryLocator | null {
    return this.daemonQuery()
  }

  private resolveNode(): AccessibilityNode | undefined {
    return this.selected()[0]
  }

  /** `text` as it may appear in a trace. */
  private traceText(text: string, secret?: boolean): string {
    return secret || this.resolveNode()?.password ? MASKED_TEXT : text
  }

  private emitResolved(matched: boolean, startedAtNs: number): void {
    if (!Diagnostics.enabled) return
    Diagnostics.emitLocatorResolved({
      query: this.description,
      matched,
      duration_ns: Diagnostics.monoNs() - startedAtNs,
      tree_version: (this.treeCache as { version?: number }).version ?? 0,
    })
  }

  /**
   * Returns a new Locator with additional constraints (AND semantics).
   * `has` keeps only elements that contain a match of that locator.
   *
   * @example
   * device.locator({ className: 'Button' }).filter({ text: 'Submit' })
   * device.getByContentDesc('Card').filter({ has: device.getByText('Item 3') })
   */
  filter({ has, ...criteria }: LocatorQuery & { has?: Locator }): Locator {
    return new Locator(
      { ...this.query, ...criteria },
      this.waiter,
      this.treeCache,
      this.grpc,
      this.nthIndex,
      this.onAction,
      { ...this.scope, has: has ? [...(this.scope.has ?? []), has] : this.scope.has }
    )
  }

  /**
   * Returns a new Locator targeting only the nth match (0-indexed).
   *
   * @example
   * await device.locator({ className: 'CheckBox' }).nth(1).tap()
   */
  nth(n: number): Locator {
    return new Locator(this.query, this.waiter, this.treeCache, this.grpc, n, this.onAction, this.scope)
  }

  /**
   * Finds elements inside this one.
   *
   * @example
   * const card = device.getByContentDesc('Card').filter({ has: device.getByText('Item 3') })
   * await card.getById('btn_bookmark').tap()
   */
  locator(query: LocatorQuery): Locator {
    return new Locator(query, this.waiter, this.treeCache, this.grpc, undefined, this.onAction, { parent: this })
  }

  /** Finds elements inside this one by testTag or resource ID. */
  getById(resourceId: string): Locator {
    return this.locator({ resourceId })
  }

  /** Finds elements inside this one by visible text: a label, or an input field's hint. */
  getByText(text: string): Locator {
    return this.locator({ text })
  }

  /** Finds elements inside this one by contentDescription. */
  getByContentDesc(contentDesc: string): Locator {
    return this.locator({ contentDesc })
  }

  first(): Locator {
    return this.nth(0)
  }

  async last(): Promise<Locator> {
    const n = await this.count()
    if (n === 0) throw new Error(`last(): ${this.description} - no elements found`)
    return this.nth(n - 1)
  }

  /** Snapshot: count of nodes currently matching this locator's query. */
  async count(): Promise<number> {
    const t0 = Diagnostics.enabled ? Diagnostics.monoNs() : 0
    await this.treeCache.get()
    const n = this.matches().length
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
      `${this.description}.waitFor({ state: '${state}' })`,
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
    const ql = this.daemonQuery()
    await this.assertUnique('tap', stack)
    if (ql) {
      const res = await this.grpc.interact({
        query: ql,
        tap: true,
        scroll_into_view: options.scrollIntoView ?? false,
        wait: { timeout_ms: timeout, quiet_window_ms: 0, conditions: [] },
      })
      if (!res.success)
        throw this.appFailureSince(startedAt, stack) ?? actionError(`tap(): ${this.description} - ${res.error}`, stack)
      this.onAction?.({
        action: 'tap',
        target: this.description,
        ...(options.scrollIntoView && { scrollIntoView: true }),
        durationMs: deviceDuration(res),
      })
      return
    }
    const node = await this.waitForActionable(['attached', 'visible', 'enabled'], timeout)
    const res = await this.pressResolved(node, 'tap', timeout - (Date.now() - startedAt))
    if (!res.success)
      throw (
        this.appFailureSince(startedAt, stack) ??
        actionError(`tap(): ${this.description} - ${res.error || 'tap was not delivered'}`, stack)
      )
    this.onAction?.({
      action: 'tap',
      target: this.description,
      ...(options.scrollIntoView && { scrollIntoView: true }),
      durationMs: deviceDuration(res),
    })
  }

  /**
   * Types text into editable element, replacing its text - or after it, with
   * `append`. `keyDelayMs` types key by key.
   *
   * @example
   * await device.getById('input_search').type('dune', { keyDelayMs: 120 })
   * await device.getById('input_note').type(' (edited)', { append: true })
   */
  async type(text: string, options: TypeOptions = {}): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    const timeout = options.timeout ?? DEFAULT_TIMEOUT
    if (options.keyDelayMs !== undefined && !(options.keyDelayMs >= 0))
      throw actionError(`type(): keyDelayMs must be 0 or more, got ${options.keyDelayMs}`, stack)
    const typing = {
      type_text: text,
      ...(options.append && { type_append: true }),
      ...(options.keyDelayMs !== undefined && { key_delay_ms: Math.round(options.keyDelayMs) }),
    }
    const ql = this.daemonQuery()
    await this.assertUnique('type', stack)
    if (ql) {
      const res = await this.grpc.interact({
        query: ql,
        ...typing,
        scroll_into_view: options.scrollIntoView ?? false,
        wait: { timeout_ms: timeout, quiet_window_ms: 0, conditions: [] },
      })
      if (!res.success)
        throw this.appFailureSince(startedAt, stack) ?? actionError(`type(): ${this.description} - ${res.error}`, stack)
      this.onAction?.({
        action: 'type',
        target: this.description,
        text: this.traceText(text, options.secret),
        ...(options.scrollIntoView && { scrollIntoView: true }),
        durationMs: deviceDuration(res),
      })
      return
    }
    await this.waitForActionable(['attached', 'visible', 'enabled', 'editable'], timeout)
    const target = this.resolveNode()
    if (!target)
      throw this.appFailureSince(startedAt, stack) ?? actionError(`type(): ${this.description} - not found`, stack)
    if (!target.node_key)
      throw (
        this.appFailureSince(startedAt, stack) ?? actionError(`type(): ${this.description} - node has no key`, stack)
      )
    const res = await this.grpc.interact({
      node_key: target.node_key,
      ...typing,
      scroll_into_view: false,
      wait: undefined,
    })
    if (!res.success)
      throw this.appFailureSince(startedAt, stack) ?? actionError(`type(): ${this.description} - ${res.error}`, stack)
    this.onAction?.({
      action: 'type',
      target: this.description,
      text: this.traceText(text, options.secret),
      ...(options.scrollIntoView && { scrollIntoView: true }),
      durationMs: deviceDuration(res),
    })
  }

  async longPress(options: ActionOptions = {}): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    const timeout = options.timeout ?? DEFAULT_TIMEOUT
    const ql = this.daemonQuery()
    await this.assertUnique('longPress', stack)
    if (ql) {
      const res = await this.grpc.interact({
        query: ql,
        long_press: true,
        scroll_into_view: options.scrollIntoView ?? false,
        wait: { timeout_ms: timeout, quiet_window_ms: 0, conditions: [] },
      })
      if (!res.success)
        throw (
          this.appFailureSince(startedAt, stack) ??
          actionError(`longPress(): ${this.description} - ${res.error}`, stack)
        )
      this.onAction?.({
        action: 'longPress',
        target: this.description,
        ...(options.scrollIntoView && { scrollIntoView: true }),
        durationMs: deviceDuration(res),
      })
      return
    }
    const node = await this.waitForActionable(['attached', 'visible', 'enabled'], timeout)
    const res = await this.pressResolved(node, 'longPress', timeout - (Date.now() - startedAt))
    if (!res.success) {
      throw (
        this.appFailureSince(startedAt, stack) ??
        actionError(`longPress(): ${this.description} - ${res.error || 'long press was not delivered'}`, stack)
      )
    }
    this.onAction?.({
      action: 'longPress',
      target: this.description,
      ...(options.scrollIntoView && { scrollIntoView: true }),
      durationMs: deviceDuration(res),
    })
  }

  /**
   * Taps or long-presses a node the client resolved. By its key, so the daemon
   * acts once the node is settled where it is now (the client's tree can lag a
   * window that is still animating in); at its center when it has no key.
   */
  private async pressResolved(
    node: AccessibilityNode,
    action: 'tap' | 'longPress',
    timeout: number
  ): Promise<{ success: boolean; error: string; started_at: number; finished_at: number }> {
    if (!node.node_key) {
      const center = { x: (node.bounds.left + node.bounds.right) / 2, y: (node.bounds.top + node.bounds.bottom) / 2 }
      return action === 'tap' ? this.grpc.tap(center) : this.grpc.longPress(center)
    }
    return this.grpc.interact({
      node_key: node.node_key,
      ...(action === 'tap' ? { tap: true } : { long_press: true }),
      scroll_into_view: false,
      wait: { timeout_ms: Math.max(1, Math.round(timeout)), quiet_window_ms: 0, conditions: [] },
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
    await this.assertUnique('dragTo', stack)
    const node = await this.waitForActionable(['attached', 'visible'], options.timeout ?? DEFAULT_TIMEOUT)
    const x1 = (node.bounds.left + node.bounds.right) / 2
    const y1 = (node.bounds.top + node.bounds.bottom) / 2

    let x2: number, y2: number
    if (target instanceof Locator) {
      const targetNode = target.resolveNode()
      if (!targetNode)
        throw (
          this.appFailureSince(startedAt, stack) ??
          actionError(`dragTo(): target ${target.description} - not found`, stack)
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
        actionError(`dragTo(): ${this.description} - ${res.error || 'drag was not delivered'}`, stack)
      )
    this.onAction?.({
      action: 'dragTo',
      from: this.description,
      to: target instanceof Locator ? target.description : '(bounds)',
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
    const ql = this.daemonQuery()
    await this.assertUnique('scroll', stack)
    if (ql) {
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
          this.appFailureSince(startedAt, stack) ?? actionError(`scroll(): ${this.description} - ${res.error}`, stack)
        )
      this.onAction?.({
        action: 'scroll',
        target: this.description,
        direction: options.direction,
        durationMs: deviceDuration(res),
      })
      return
    }
    const node = await this.waitForActionable(['attached', 'visible'], timeout)
    if (!(await this.scrollNode(node, options.direction, options.distance)))
      throw (
        this.appFailureSince(startedAt, stack) ??
        actionError(`scroll(): ${this.description} - scroll was not delivered`, stack)
      )
    this.onAction?.({ action: 'scroll', target: this.description, direction: options.direction })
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
    const ql = this.daemonQuery()
    await this.assertUnique('swipe', stack)
    if (ql) {
      const res = await this.grpc.interact({
        query: ql,
        swipe_finger: { direction, ...(options.distance !== undefined && { distance_px: options.distance }) },
        scroll_into_view: false,
        wait: { timeout_ms: timeout, quiet_window_ms: 0, conditions: [] },
      })
      if (!res.success)
        throw (
          this.appFailureSince(startedAt, stack) ?? actionError(`swipe(): ${this.description} - ${res.error}`, stack)
        )
      this.onAction?.({
        action: 'swipe',
        target: this.description,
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
        actionError(`swipe(): ${this.description} - ${res.error || 'swipe was not delivered'}`, stack)
      )
    this.onAction?.({ action: 'swipe', target: this.description, direction, durationMs: deviceDuration(res) })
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
    const ql = this.daemonQuery()
    await this.assertUnique('clearText', stack)
    if (ql) {
      const res = await this.grpc.interact({
        query: ql,
        clear_text: true,
        scroll_into_view: options.scrollIntoView ?? false,
        wait: { timeout_ms: timeout, quiet_window_ms: 0, conditions: [] },
      })
      if (!res.success)
        throw (
          this.appFailureSince(startedAt, stack) ??
          actionError(`clearText(): ${this.description} - ${res.error}`, stack)
        )
      this.onAction?.({
        action: 'clearText',
        target: this.description,
        ...(options.scrollIntoView && { scrollIntoView: true }),
        durationMs: deviceDuration(res),
      })
      return
    }
    await this.waitForActionable(['attached', 'visible', 'enabled', 'editable'], timeout)
    const target = this.resolveNode()
    if (!target)
      throw this.appFailureSince(startedAt, stack) ?? actionError(`clearText(): ${this.description} - not found`, stack)
    const res = await this.grpc.interact({
      node_key: target.node_key,
      clear_text: true,
      scroll_into_view: false,
      wait: undefined,
    })
    if (!res.success)
      throw (
        this.appFailureSince(startedAt, stack) ?? actionError(`clearText(): ${this.description} - ${res.error}`, stack)
      )
    this.onAction?.({
      action: 'clearText',
      target: this.description,
      ...(options.scrollIntoView && { scrollIntoView: true }),
      durationMs: deviceDuration(res),
    })
  }

  /** The crash / ANR of the app under test since `startedAt`, as the error to throw instead. */
  private appFailureSince(startedAt: number, stack: string): Error | undefined {
    const failure = this.waiter.appFailureSince(startedAt)
    if (!failure) return undefined
    const err = new AppFailureError(failure, this.description)
    err.stack = `${err.message}
${stack}`
    return err
  }

  /**
   * Strict mode: an action on a locator that matches several elements fails
   * instead of picking one, listing each match with a locator that targets
   * only it. Bounds locators are exempt - nested nodes often share bounds.
   */
  private async assertUnique(action: string, stack: string): Promise<void> {
    if (this.nthIndex !== undefined || (this.query.bounds !== undefined && !this.scoped)) return
    const tree = await this.treeCache.get()
    const matches = this.matches()
    if (matches.length > 1) {
      throw actionError(`${action}(): ${ambiguityMessage(this.description, matches, tree.nodes)}`, stack)
    }
  }

  /** @internal - used by `expect(...)` retry helpers to wait for a per-node predicate. */
  [WAIT_FOR_NODE](
    predicate: (node: AccessibilityNode | undefined) => boolean,
    timeout: number,
    label: string,
    stack?: string
  ): Promise<void> {
    return this.waiter
      .waitUntil((_tree) => predicate(this.resolveNode()), timeout, label, stack)
      .catch((err: unknown) => {
        if (err instanceof Error && err.message.startsWith('Timed out')) {
          err.message += `\n  Received: ${describeReceived(this.resolveNode())}`
          if (stack) err.stack = `${err.message}\n${stack}`
        }
        throw err
      })
  }

  /**
   * Scrolls until this element is visible: the list it is in - or, while it is
   * not in the tree yet, the largest list on screen - forward first, then back.
   *
   * @example
   * await device.getById('item_42').scrollIntoView()
   * await expect(device.getById('item_42')).toBeVisible()
   */
  async scrollIntoView(options: { timeout?: number } = {}): Promise<void> {
    const stack = callerStack()
    const startedAt = Date.now()
    const timeout = options.timeout ?? DEFAULT_TIMEOUT
    const ql = this.daemonQuery()
    if (ql) {
      const res = await this.grpc.interact({
        query: ql,
        reveal: true,
        scroll_into_view: true,
        wait: { timeout_ms: timeout, quiet_window_ms: 0, conditions: [] },
      })
      if (!res.success)
        throw (
          this.appFailureSince(startedAt, stack) ??
          actionError(`scrollIntoView(): ${this.description} - ${res.error}`, stack)
        )
      this.onAction?.({
        action: 'scroll',
        target: this.description,
        direction: 'into view',
        durationMs: deviceDuration(res),
      })
      return
    }
    await this.scrollIntoViewOnClient(Date.now() + timeout, stack)
    this.onAction?.({ action: 'scroll', target: this.description, direction: 'into view' })
  }

  /**
   * scrollIntoView() for locators the daemon cannot resolve. The daemon still
   * picks the container: the target's list, or the parent's while the target
   * is not in the tree.
   */
  private async scrollIntoViewOnClient(deadline: number, stack: string): Promise<void> {
    let forward = true
    let atEnd = false
    // As on the daemon: after a scroll, done only once the target's bounds read the same twice.
    let scrolled = false
    let lastBounds: string | undefined
    for (;;) {
      await this.treeCache.get()
      const node = this.resolveNode()
      if (node?.visible) {
        const bounds = JSON.stringify(node.bounds)
        if (!scrolled || bounds === lastBounds || Date.now() >= deadline) return
        lastBounds = bounds
        await this.waiter.nextChange(100)
        continue
      }
      if (Date.now() >= deadline) {
        throw actionError(`scrollIntoView(): ${this.description} - not visible after scrolling both ways`, stack)
      }
      const anchor = node ?? this.scope.parent?.resolveNode()
      const res = await this.grpc.scroll({ node_key: anchor?.node_key ?? '', forward })
      if (res.success) {
        atEnd = false
        scrolled = true
        lastBounds = undefined
      } else if (!atEnd) {
        atEnd = true // re-check once the list settles before turning around
      } else if (forward) {
        forward = false
        atEnd = false
      } else {
        throw actionError(`scrollIntoView(): ${this.description} - not found in either direction`, stack)
      }
      await this.settle(Math.max(0, deadline - Date.now()))
    }
  }

  /** Waits until no UI event arrived for 150 ms (at most 1 s or `maxMs`), e.g. after a scroll. */
  private async settle(maxMs: number): Promise<void> {
    const until = Date.now() + Math.min(1_000, maxMs)
    while (Date.now() < until) {
      const t0 = Date.now()
      await this.waiter.nextChange(150)
      if (Date.now() - t0 >= 150) return
    }
  }

  private async waitForActionable(checks: ActionCheck[], timeout: number): Promise<AccessibilityNode> {
    const deadline = Date.now() + timeout

    const waitId = Diagnostics.enabled ? Diagnostics.nextWaitId() : ''
    const waitT0 = Diagnostics.enabled ? Diagnostics.monoNs() : 0
    if (Diagnostics.enabled) {
      Diagnostics.emitWaitStarted({
        wait_id: waitId,
        kind: 'client_actionable',
        target: this.description,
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
        const lines = results.map((r) => `  ${r.passed ? green(`✓ ${r.check}`) : red(`✗ ${r.check}`)}`).join('\n')
        const err = new Error(`${this.description} not actionable after ${timeout}ms\n${lines}`)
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

/** How many matches a "matched N elements" error lists. */
const MAX_LISTED_MATCHES = 10

/**
 * "matched N elements" with each match and a locator that targets only it:
 * its own unique id, text or description, else one scoped to its nearest
 * ancestor with a unique id, else `.nth()`.
 */
function ambiguityMessage(description: string, matches: AccessibilityNode[], all: AccessibilityNode[]): string {
  const allForSuggest = all.map(toSuggestNode)
  const lines = matches.slice(0, MAX_LISTED_MATCHES).map((node, i) => {
    const hidden = node.visible ? '' : ', not visible'
    const fix = uniqueLocatorFor(node, all, allForSuggest) ?? `${asCode(description)}.nth(${i})`
    return `  ${i + 1}) ${summarize(node)}${hidden}\n     → ${fix}`
  })
  if (matches.length > MAX_LISTED_MATCHES) lines.push(`  … and ${matches.length - MAX_LISTED_MATCHES} more`)
  return `${description} matched ${matches.length} elements:\n${lines.join('\n')}`
}

/** A plain locator's description is valid code once prefixed with `device.`; scoped ones are shown as they are. */
function asCode(description: string): string {
  const plain =
    description.startsWith('locator({') && !description.includes(' >> ') && !description.includes('.filter(')
  return plain ? `device.${description}` : description
}

function toSuggestNode(n: AccessibilityNode) {
  return {
    resourceId: n.resource_id,
    text: n.text,
    contentDesc: n.content_desc,
    className: n.class_name,
    hint: n.hint,
    editable: n.editable,
  }
}

function summarize(n: AccessibilityNode): string {
  const parts = [n.class_name.split('.').pop() || 'node']
  if (n.resource_id) parts.push(`id='${shortId(n.resource_id)}'`)
  if (n.text) parts.push(`text='${n.text}'`)
  if (n.content_desc) parts.push(`desc='${n.content_desc}'`)
  const b = n.bounds
  parts.push(`at (${b.left},${b.top})-(${b.right},${b.bottom})`)
  return parts.join(' ')
}

function uniqueLocatorFor(
  node: AccessibilityNode,
  all: AccessibilityNode[],
  allForSuggest: ReturnType<typeof toSuggestNode>[]
): string | undefined {
  const own = suggestLocators(toSuggestNode(node), allForSuggest).find((s) => s.unique)
  if (own) return `device.${own.code}`
  const ancestors = all
    .filter((a) => a.resource_id && isInside(node, a))
    .sort((a, b) => pathOf(b).length - pathOf(a).length)
  for (const ancestor of ancestors) {
    const id = shortId(ancestor.resource_id)
    if (all.filter((n) => n.resource_id && shortId(n.resource_id) === id).length !== 1) continue
    const inside = all.filter((n) => isInside(n, ancestor)).map(toSuggestNode)
    const scoped = suggestLocators(toSuggestNode(node), inside).find((s) => s.unique)
    if (scoped) return `device.getById('${escape(id)}').${scoped.code}`
  }
  return undefined
}

export { callerStack } from './utils/userError.js'

function deviceDuration(res: { started_at?: number; finished_at?: number }): number | undefined {
  const s = res.started_at
  const f = res.finished_at
  return !s || !f ? undefined : f - s
}

/** The daemon-side form of a locator, or null when it can only be resolved on the client (bounds). */
function toQueryLocator(q: LocatorQuery, nthIndex?: number): QueryLocator | null {
  if (q.bounds !== undefined) return null
  return {
    ...(nthIndex !== undefined && { index: nthIndex }),
    ...(q.resourceId !== undefined && { resource_id: q.resourceId }),
    ...(q.text !== undefined && { text: q.text }),
    ...(q.contentDesc !== undefined && { content_desc: q.contentDesc }),
    ...(q.className !== undefined && { class_name: q.className }),
  }
}

/** What an assertion that timed out last saw: the element's text and state, or that none matched. */
function describeReceived(node: AccessibilityNode | undefined): string {
  if (!node) return 'no element matches'
  const states = [
    node.visible ? 'visible' : 'not visible',
    node.enabled ? 'enabled' : 'disabled',
    ...(node.checked ? ['checked'] : []),
    ...(node.selected ? ['selected'] : []),
  ]
  const text = node.password ? MASKED_TEXT : node.text
  return `text ${JSON.stringify(text)}, content description ${JSON.stringify(node.content_desc)} (${states.join(', ')})`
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
