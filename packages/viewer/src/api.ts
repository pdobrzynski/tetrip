import type { ActionTraceEntry, IndexEntry, NetworkTraceEntry, Step, TraceEntry } from './types'
import type { DiagnosticEvent, DiagnosticEventWithMs, DiagnosticsBundle, DiagnosticsHeader } from './diag-types'

export async function fetchTraces(): Promise<IndexEntry[]> {
  const res = await fetch('/api/traces')
  if (!res.ok) throw new Error('Failed to load traces')
  return res.json() as Promise<IndexEntry[]>
}

export async function fetchTrace(name: string): Promise<TraceEntry[]> {
  const res = await fetch(`/api/trace/${encodeURIComponent(name)}`)
  if (!res.ok) throw new Error(`Failed to load trace: ${name}`)
  return res.json() as Promise<TraceEntry[]>
}

export function screenshotUrl(traceName: string, file: string): string {
  return `/api/screenshot/${encodeURIComponent(traceName)}/${file}`
}

/** Group flat trace entries into renderable Step objects. */
export function buildSteps(entries: TraceEntry[], traceName: string): Step[] {
  const steps: Step[] = []
  let cur: Step | null = null
  let idx = 0

  for (const e of entries) {
    switch (e.kind) {
      case 'meta':
        continue
      case 'action':
        cur = { type: 'action', index: idx++, entry: e, events: [], ssUrl: null }
        steps.push(cur)
        break
      case 'navigation':
        cur = null
        steps.push({ type: 'nav', index: idx++, entry: e, events: [], ssUrl: null })
        break
      case 'permission':
        cur = null
        steps.push({ type: 'perm', index: idx++, entry: e, events: [], ssUrl: null })
        break
      case 'system':
        cur = { type: 'system', index: idx++, entry: e, events: [], ssUrl: null }
        steps.push(cur)
        break
      case 'network':
        // UI events keep attaching to the action that triggered the request.
        steps.push({ type: 'net', index: idx++, entry: e, events: [], ssUrl: null })
        break
      case 'screenshot': {
        const url = screenshotUrl(traceName, e.file)
        if (e.step === -1) {
          steps.push({ type: 'failure', index: idx++, entry: e, events: [], ssUrl: url })
        } else if (cur) {
          cur.ssUrl = url
        }
        break
      }
      case 'ui':
        if (cur) cur.events.push(e)
        break
    }
  }

  return steps
}

/**
 * Fetch and parse `diagnostics.jsonl` for a trace. Returns null when the
 * server replies 204 (diagnostics were disabled for this run). Throws for
 * any other failure so the caller can surface a real error.
 *
 * The first line is the header; subsequent lines are events. Each event's
 * mono_ns is converted to ms-since-trace-start so it can be plotted on the
 * same axis as the screenshot/action timeline. Daemon events first cross
 * the daemon→client mono offset captured during the run.
 */
export async function fetchDiagnostics(name: string): Promise<DiagnosticsBundle | null> {
  const res = await fetch(`/api/diagnostics/${encodeURIComponent(name)}`)
  if (res.status === 204) return null
  if (!res.ok) throw new Error(`Failed to load diagnostics: ${name}`)
  const text = await res.text()
  const lines = text.split('\n').filter((l) => l.length > 0)
  if (lines.length === 0) return null

  const header = JSON.parse(lines[0]!) as DiagnosticsHeader
  if (!('meta' in header) || header.meta !== true) {
    throw new Error('diagnostics.jsonl missing meta header line')
  }

  const offsetNs = header.daemonMonoOffsetNs ?? 0
  const t0 = header.traceStartedAtClientMonoNs

  const events: DiagnosticEventWithMs[] = []
  for (let i = 1; i < lines.length; i++) {
    const raw = JSON.parse(lines[i]!) as DiagnosticEvent
    const clientMono = raw.source === 'daemon' ? raw.mono_ns + offsetNs : raw.mono_ns
    const ms = (clientMono - t0) / 1e6
    events.push({ ...raw, ms, _key: `${i}` })
  }

  events.sort((a, b) => a.ms - b.ms)
  return { header, events }
}

/** `GET api.example.com/items` - the mock server's own host (the launch extra) is left out. */
export function networkLabel(e: Pick<NetworkTraceEntry, 'method' | 'host' | 'path'>): string {
  const local = !e.host || /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(e.host)
  const target = local ? e.path : `${e.host}${e.path}`
  return e.method === 'CONNECT' ? target : `${e.method} ${target}`
}

/** `1.2 KB` */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export function actionLabel(entry: ActionTraceEntry): string {
  switch (entry.action) {
    case 'tap':
      return `tap  ${entry.target}`
    case 'type':
      return `type  "${entry.text}"`
    case 'clearText':
      return `clearText  ${entry.target}`
    case 'longPress':
      return `longPress  ${entry.target}`
    case 'swipe':
      return `swipe ${entry.direction}  ${entry.target}`
    case 'scroll':
      return `scroll ${entry.direction}  ${entry.target}`
    case 'dragTo':
      return `drag  ${entry.from} → ${entry.to}`
    case 'goBack':
      return 'goBack'
    case 'assert':
      return `assert ${entry.assertion}  ${entry.target}`
    case 'visualAssert':
      return `toHaveView("${entry.name}")`
    case 'batch':
      return `batch (${entry.steps.length} steps)`
  }
}

/**
 * `await device.route('GET api.example.com/items?page=1', { json: … })` - a
 * route answering like the recorded exchange did. Null when the exchange has
 * no response to copy (a passthrough tunnel, a failure).
 */
export function routeSnippet(
  e: Pick<NetworkTraceEntry, 'method' | 'host' | 'path' | 'query' | 'status' | 'responseBody'>
): string | null {
  if (e.method === 'CONNECT' || e.status === undefined) return null
  const local = !e.host || /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(e.host)
  const spec = `${e.method} ${local ? '' : e.host}${e.path}${e.query ?? ''}`
  const fields: string[] = []
  if (e.status !== 200) fields.push(`status: ${e.status}`)
  const body = e.responseBody ?? ''
  if (body) {
    try {
      fields.push(`json: ${JSON.stringify(JSON.parse(body), null, 2).replace(/\n/g, '\n  ')}`)
    } catch {
      fields.push(`body: ${JSON.stringify(body)}`)
    }
  }
  const quoted = `'${spec.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
  return `await device.route(${quoted}, ${fields.length ? `{ ${fields.join(', ')} }` : '{}'})`
}
