import { EventEmitter } from 'events'
import { performance } from 'perf_hooks'
import { DiagnosticCategory } from '../generated/device.js'
import type {
  ActionStarted,
  ActionFinished,
  AccessibilityEventReceived,
  TreeInvalidated,
  DiffProduced,
  WaitStarted,
  WaitResolved,
  LocatorResolved,
  BatchStep,
  DiagnosticEvent,
} from '../generated/device.js'

/**
 * Client-side diagnostics bus. Mirrors the daemon's Diagnostics object:
 * per-category ring buffers, near-zero overhead when disabled, monotonic
 * timestamps, and short numeric IDs for correlation.
 *
 * Two responsibilities:
 *  1. Local-only emission - Locator/Waiter/BatchBuilder emit here even when
 *     the daemon stream is not connected. This is what makes the bus
 *     "standalone" (per phase 1 decision).
 *  2. Daemon merge - DiagnosticsStream consumes the daemon's StreamDiagnostics
 *     RPC and forwards events here verbatim (tagged source="daemon"). The bus
 *     does not rewrite `mono_ns` on daemon events; the daemon→client clock
 *     offset is tracked separately and written as a header line in the JSONL
 *     artifact so the viewer can align timelines without lossy translation.
 *
 * Gating: enabled when MOBLIGHT_DIAG is set to a truthy value, or when
 * `Diagnostics.setEnabled(true)` is called by a test/harness. Disabled by
 * default - emitters short-circuit on a single boolean read.
 */
export class DiagnosticsBus {
  // Per-category ring buffer sizes. Identical defaults to the daemon side
  // because the two buses serve the same viewer; matching capacities keep
  // the post-mortem window comparable.
  private readonly capacities: Record<DiagnosticCategory, number> = {
    [DiagnosticCategory.DIAG_ACTION]: 1_000,
    [DiagnosticCategory.DIAG_A11Y]: 5_000,
    [DiagnosticCategory.DIAG_TREE]: 5_000,
    [DiagnosticCategory.DIAG_WAIT]: 1_000,
    [DiagnosticCategory.DIAG_LOCATOR]: 2_000,
    [DiagnosticCategory.DIAG_BATCH]: 1_000,
    [DiagnosticCategory.UNRECOGNIZED]: 100,
  }

  private readonly buffers = new Map<DiagnosticCategory, DiagnosticEvent[]>()
  private readonly emitter = new EventEmitter()

  // Daemon→client mono-clock offset, computed once from the first daemon
  // event that carries wall_ms != 0. Defined here (not in the consumer) so
  // any subscriber writing a trace artifact can grab it without coupling to
  // the stream object.
  private _daemonMonoOffsetNs: number | null = null

  private _enabled = (() => {
    const v = process.env.MOBLIGHT_DIAG
    return v === '1' || v === 'true' || v === 'on'
  })()

  // Per-kind monotonic ID counters. Short ("a1", "w7") for viewer readability.
  private actionSeq = 0
  private waitSeq = 0
  private locatorSeq = 0
  private batchSeq = 0

  constructor() {
    // Allow many subscribers (fixtures × parallel tests × viewer pipe).
    this.emitter.setMaxListeners(0)
    for (const cat of Object.values(DiagnosticCategory)) {
      if (typeof cat === 'number') this.buffers.set(cat, [])
    }
  }

  // ── Gating ────────────────────────────────────────────────────────────────

  get enabled(): boolean {
    return this._enabled
  }

  /** Test/harness hook. Production code reads MOBLIGHT_DIAG once at startup. */
  setEnabled(value: boolean): void {
    this._enabled = value
  }

  // ── Time ──────────────────────────────────────────────────────────────────

  /**
   * Monotonic nanosecond timestamp, same domain as `performance.now()`.
   * Daemon events carry `SystemClock.elapsedRealtimeNanos()` which lives in a
   * different domain - the consumer captures the offset on first event.
   */
  monoNs(): number {
    // performance.now() is millis as a double; multiply to ns. The viewer
    // already deals in ns end-to-end so we keep the unit consistent here.
    return Math.round(performance.now() * 1e6)
  }

  // ── Clock sync ────────────────────────────────────────────────────────────

  /**
   * Called once by DiagnosticsStream with the offset that maps a daemon
   * mono_ns to a client mono_ns. Subsequent calls are ignored - the first
   * event of a session anchors the timeline.
   */
  setDaemonMonoOffsetNs(offsetNs: number): void {
    if (this._daemonMonoOffsetNs === null) this._daemonMonoOffsetNs = offsetNs
  }

  /** null until the daemon stream sends its first event. */
  get daemonMonoOffsetNs(): number | null {
    return this._daemonMonoOffsetNs
  }

  // ── ID generation ─────────────────────────────────────────────────────────

  nextActionId(): string {
    return `ca${++this.actionSeq}`
  }
  nextWaitId(): string {
    return `cw${++this.waitSeq}`
  }
  nextLocatorId(): string {
    return `cl${++this.locatorSeq}`
  }
  nextBatchId(): string {
    return `cb${++this.batchSeq}`
  }

  // ── Emit / subscribe ──────────────────────────────────────────────────────

  /**
   * Drop a fully-formed event on the bus. Used by the daemon stream consumer
   * (events already have source="daemon" set). Local emitters should prefer
   * the typed helpers below - they fill in source/category/mono_ns.
   */
  emitRaw(event: DiagnosticEvent): void {
    if (!this._enabled) return
    this.push(event)
  }

  on(handler: (event: DiagnosticEvent) => void): () => void {
    this.emitter.on('event', handler)
    return () => this.emitter.off('event', handler)
  }

  /**
   * Snapshot of all buffered events sorted by mono_ns. Daemon and client
   * events sit on different mono clocks; the viewer applies
   * `daemonMonoOffsetNs` before drawing. Sorting here is by raw mono_ns so
   * the order is at least stable per source.
   */
  snapshot(): DiagnosticEvent[] {
    const out: DiagnosticEvent[] = []
    for (const ring of this.buffers.values()) out.push(...ring)
    out.sort((a, b) => a.mono_ns - b.mono_ns)
    return out
  }

  /** Test helper. */
  clear(): void {
    for (const ring of this.buffers.values()) ring.length = 0
    this._daemonMonoOffsetNs = null
    this.actionSeq = this.waitSeq = this.locatorSeq = this.batchSeq = 0
  }

  // ── Typed local emitters ──────────────────────────────────────────────────
  // Each guards on `_enabled` first so disabled callers pay just the read.

  emitActionStarted(payload: ActionStarted): void {
    if (!this._enabled) return
    this.push(this.build(DiagnosticCategory.DIAG_ACTION, { action_started: payload }))
  }

  emitActionFinished(payload: ActionFinished): void {
    if (!this._enabled) return
    this.push(this.build(DiagnosticCategory.DIAG_ACTION, { action_finished: payload }))
  }

  emitA11yReceived(payload: AccessibilityEventReceived): void {
    if (!this._enabled) return
    this.push(this.build(DiagnosticCategory.DIAG_A11Y, { a11y_received: payload }))
  }

  emitTreeInvalidated(payload: TreeInvalidated): void {
    if (!this._enabled) return
    this.push(this.build(DiagnosticCategory.DIAG_TREE, { tree_invalidated: payload }))
  }

  emitDiffProduced(payload: DiffProduced): void {
    if (!this._enabled) return
    this.push(this.build(DiagnosticCategory.DIAG_TREE, { diff_produced: payload }))
  }

  emitWaitStarted(payload: WaitStarted): void {
    if (!this._enabled) return
    this.push(this.build(DiagnosticCategory.DIAG_WAIT, { wait_started: payload }))
  }

  emitWaitResolved(payload: WaitResolved): void {
    if (!this._enabled) return
    this.push(this.build(DiagnosticCategory.DIAG_WAIT, { wait_resolved: payload }))
  }

  emitLocatorResolved(payload: LocatorResolved): void {
    if (!this._enabled) return
    this.push(this.build(DiagnosticCategory.DIAG_LOCATOR, { locator_resolved: payload }))
  }

  emitBatchStep(payload: BatchStep): void {
    if (!this._enabled) return
    this.push(this.build(DiagnosticCategory.DIAG_BATCH, { batch_step: payload }))
  }

  // ── internals ─────────────────────────────────────────────────────────────

  private build(
    category: DiagnosticCategory,
    payload: Partial<DiagnosticEvent>,
  ): DiagnosticEvent {
    return {
      mono_ns: this.monoNs(),
      wall_ms: 0,
      source: 'client',
      category,
      action_started: undefined,
      action_finished: undefined,
      a11y_received: undefined,
      tree_invalidated: undefined,
      diff_produced: undefined,
      wait_started: undefined,
      wait_resolved: undefined,
      locator_resolved: undefined,
      batch_step: undefined,
      ...payload,
    }
  }

  private push(event: DiagnosticEvent): void {
    const ring = this.buffers.get(event.category)
    if (!ring) return
    const cap = this.capacities[event.category] ?? 1_000
    ring.push(event)
    if (ring.length > cap) ring.splice(0, ring.length - cap)
    this.emitter.emit('event', event)
  }
}

/** Process-wide singleton - Diagnostics state is shared across all sessions. */
export const Diagnostics = new DiagnosticsBus()
