import type { Step } from '../types'
import type { DiagnosticsBundle } from '../diag-types'

export type UINode = {
  id: string
  bounds: { left: number; top: number; right: number; bottom: number }
  text?: string
  contentDesc?: string
  hint?: string
  resourceId?: string
  className?: string
  packageName?: string
  /** Categorical role token derived from className/roleDescription, shown in the Inspector. */
  role?: string
  /** Raw setRoleDescription() value (Compose semantics, AppCompat). Free-form, locale-dependent. */
  roleDescription?: string
  clickable?: boolean
  longClickable?: boolean
  focusable?: boolean
  focused?: boolean
  selected?: boolean
  checkable?: boolean
  checked?: boolean
  enabled?: boolean
  editable?: boolean
  scrollable?: boolean
  password?: boolean
  actions?: string[]
  depth?: number
  index?: number
  parentId?: string
  children?: UINode[]
}

export type TraceMeta = {
  test: string
  status: string | undefined
  duration: number | undefined
  retries: number
}

export type ActionRequest =
  | { kind: 'tap'; nodeId: string }
  | { kind: 'longPress'; nodeId: string }
  | { kind: 'scroll'; nodeId: string; direction: 'up' | 'down' | 'left' | 'right' }
  | { kind: 'type'; text: string }
  | { kind: 'goBack' }

export interface TraceAdapter {
  load(): Promise<void>
  getMeta(): TraceMeta | null
  getSteps(): Step[]
  getScreenshotUrl(stepIndex: number): string | null
  getNodes(stepIndex: number): UINode[]
  /**
   * Returns the diagnostics bundle for this trace, or null when the trace
   * has no diagnostics (run without TETRIP_DIAG). Live mode returns null
   * - the inspector doesn't surface per-test diagnostics.
   */
  getDiagnostics?(): DiagnosticsBundle | null

  // Live-only - absent in replay mode.
  subscribe?(cb: () => void): () => void
  performAction?(action: ActionRequest): Promise<void>
}
