// Lightweight mirror of the DiagnosticEvent wire shape produced by
// @moblight/client. Defined locally so the viewer has no compile-time
// dependency on the client package (the JSONL is plain JSON over HTTP).

export type DiagSource = 'daemon' | 'client'

export enum DiagCategory {
  Action = 0,
  A11y = 1,
  Tree = 2,
  Wait = 3,
  Locator = 4,
  Batch = 5,
  Unknown = -1,
}

export type ActionStarted = { action_id: string; kind: string; target: string }
export type ActionFinished = { action_id: string; success: boolean; error: string; duration_ns: number }
export type AccessibilityEventReceived = { event_type: number; package_name: string; class_name: string }
export type TreeInvalidated = { reason: string }
export type DiffProduced = {
  added_count: number
  removed_count: number
  changed_count: number
  duration_ns: number
  node_count: number
}
export type WaitStarted = { wait_id: string; kind: string; target: string; timeout_ms: number }
export type WaitResolved = { wait_id: string; success: boolean; reason: string; duration_ns: number }
export type LocatorResolved = { query: string; matched: boolean; duration_ns: number; tree_version: number }
export type BatchStep = { batch_id: string; index: number; kind: string }

export type DiagnosticEvent = {
  mono_ns: number
  wall_ms: number
  source: DiagSource
  category: number
  action_started?: ActionStarted
  action_finished?: ActionFinished
  a11y_received?: AccessibilityEventReceived
  tree_invalidated?: TreeInvalidated
  diff_produced?: DiffProduced
  wait_started?: WaitStarted
  wait_resolved?: WaitResolved
  locator_resolved?: LocatorResolved
  batch_step?: BatchStep
}

export type DiagnosticsHeader = {
  meta: true
  daemonMonoOffsetAtStartNs: number | null
  daemonMonoOffsetNs: number | null
  traceStartedAtWallMs: number
  traceStartedAtClientMonoNs: number
}

/** Diagnostics bundle plus derived helpers shared by Timeline + DetailPanel. */
export type DiagnosticsBundle = {
  header: DiagnosticsHeader
  events: DiagnosticEventWithMs[]
}

/** Each event annotated with its position on the trace's ms axis. */
export type DiagnosticEventWithMs = DiagnosticEvent & { ms: number; _key: string }
