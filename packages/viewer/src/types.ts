export type IndexEntry = {
  /** Base name of the trace zip. Missing in traces saved before it existed, which used `name`. */
  id?: string
  name: string
  /** Serial of the device the trace was recorded on (traces since 2026-10). */
  device?: string
  status: string | undefined
  duration: number | undefined
  retries: number
  savedAt: number
  file?: string
}

/** What to ask the trace server for to load this entry. */
export function traceKey(entry: IndexEntry): string {
  return entry.id ?? entry.name
}

/** Subset of AccessibilityNode fields embedded in a verbose UI diff. */
export type DiffNodeFields = {
  node_key?: string
  resource_id?: string
  class_name?: string
  text?: string
  content_desc?: string
  bounds?: { left: number; top: number; right: number; bottom: number }
  clickable?: boolean
  focused?: boolean
  visible?: boolean
  enabled?: boolean
  checked?: boolean
  editable?: boolean
  scrollable?: boolean
  content_hash?: number
}

/** Diff payload - verbose mode carries the full node, lightweight mode carries flat text/visible. */
export type TraceDiff =
  | { kind: string; key: string; text: string; visible: boolean; node?: undefined }
  | { kind: string; key: string; node: DiffNodeFields | null; text?: undefined; visible?: undefined }

export type MetaTraceEntry = {
  ms: number
  kind: 'meta'
  test: string
  status?: string
  duration?: number
  retries: number
}

export type UITraceEntry = {
  ms: number
  kind: 'ui'
  type: string
  source_id: string
  text: string
  diffs: TraceDiff[]
  // verbose-only fields
  seq?: number
  server_ts?: string | number
  diff_count?: number
}

export type ActionTraceEntry =
  | { ms: number; kind: 'action'; action: 'tap'; target: string; scrollIntoView?: boolean; durationMs?: number }
  | {
      ms: number
      kind: 'action'
      action: 'type'
      target: string
      text: string
      scrollIntoView?: boolean
      durationMs?: number
    }
  | { ms: number; kind: 'action'; action: 'clearText'; target: string; scrollIntoView?: boolean; durationMs?: number }
  | { ms: number; kind: 'action'; action: 'longPress'; target: string; scrollIntoView?: boolean; durationMs?: number }
  | { ms: number; kind: 'action'; action: 'dragTo'; from: string; to: string; durationMs?: number }
  | { ms: number; kind: 'action'; action: 'swipe'; target: string; direction: string; durationMs?: number }
  | { ms: number; kind: 'action'; action: 'scroll'; target: string; direction: string; durationMs?: number }
  | { ms: number; kind: 'action'; action: 'goBack'; durationMs?: number }
  | { ms: number; kind: 'action'; action: 'batch'; steps: string[] }
  | { ms: number; kind: 'action'; action: 'assert'; assertion: string; target: string; result: 'pass' | 'fail' }
  | {
      ms: number
      kind: 'action'
      action: 'visualAssert'
      name: string
      result: 'pass' | 'fail'
      numDiff?: number
      diffPct?: string
      diffDataUrl?: string
    }

export type NavigationTraceEntry = {
  ms: number
  kind: 'navigation'
  from: string
  to: string
  fromLabel: string
  toLabel: string
}

export type PermissionTraceEntry = {
  ms: number
  kind: 'permission'
  permission: string
}

/** A device-level operation: lifecycle, settings, network, notifications. */
export type SystemTraceEntry = {
  ms: number
  kind: 'system'
  action: string
  detail?: string
  durationMs?: number
}

/** A request the app sent to moblight's mock server - or the test sent itself - with the response (or failure). */
export type NetworkTraceEntry = {
  ms: number
  kind: 'network'
  method: string
  /** Host the app addressed; missing in traces recorded before proxy mode. */
  host?: string
  path: string
  /** The query string, `?page=2`. */
  query?: string
  /** When the request arrived (ms since epoch). */
  at?: number
  /** The app that sent it, in proxy mode (unknown when several apps connected at once). */
  app?: string
  /** Sent by an app other than the ones the test launched. */
  otherApp?: boolean
  /** mocked: answered by a route · inspected: forwarded to the real server · passthrough: tunnelled unread · test: sent by the test */
  traffic?: 'mocked' | 'inspected' | 'passthrough' | 'test'
  status?: number
  matched: boolean
  durationMs: number
  bytes?: number
  requestHeaders?: Record<string, string>
  responseHeaders?: Record<string, string>
  requestBody?: string
  responseBody?: string
  failure?: string
}

export type ScreenshotTraceEntry = {
  ms: number
  kind: 'screenshot'
  /** Action index this screenshot follows; -1 = failure screenshot at test end. */
  step: number
  file: string
}

export type TraceEntry =
  | MetaTraceEntry
  | UITraceEntry
  | ActionTraceEntry
  | NavigationTraceEntry
  | PermissionTraceEntry
  | SystemTraceEntry
  | NetworkTraceEntry
  | ScreenshotTraceEntry

export type Step =
  | { type: 'action'; index: number; entry: ActionTraceEntry; events: UITraceEntry[]; ssUrl: string | null }
  | { type: 'nav'; index: number; entry: NavigationTraceEntry; events: UITraceEntry[]; ssUrl: string | null }
  | { type: 'perm'; index: number; entry: PermissionTraceEntry; events: UITraceEntry[]; ssUrl: string | null }
  | { type: 'system'; index: number; entry: SystemTraceEntry; events: UITraceEntry[]; ssUrl: string | null }
  | { type: 'net'; index: number; entry: NetworkTraceEntry; events: UITraceEntry[]; ssUrl: string | null }
  | { type: 'failure'; index: number; entry: ScreenshotTraceEntry; events: UITraceEntry[]; ssUrl: string | null }

export type StepType = Step['type']
