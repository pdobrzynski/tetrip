import type { IndexEntry, TraceEntry, Step } from './types'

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
    if (e.kind === 'meta') continue

    if (e.kind === 'action') {
      cur = { type: 'action', index: idx++, entry: e, events: [], ssUrl: null }
      steps.push(cur)
    } else if (e.kind === 'navigation') {
      cur = null
      steps.push({ type: 'nav', index: idx++, entry: e, events: [], ssUrl: null })
    } else if (e.kind === 'permission') {
      cur = null
      steps.push({ type: 'perm', index: idx++, entry: e, events: [], ssUrl: null })
    } else if (e.kind === 'screenshot') {
      const file = e.file as string
      const url  = screenshotUrl(traceName, file)
      if ((e.step as number) === -1) {
        steps.push({ type: 'failure', index: idx++, entry: e, events: [], ssUrl: url })
      } else if (cur) {
        cur.ssUrl = url
      }
    } else if (e.kind === 'ui') {
      if (cur) cur.events.push(e)
    }
  }

  return steps
}

export function actionLabel(entry: TraceEntry): string {
  const a = entry.action as string
  if (a === 'tap')       return `tap  ${entry.target}`
  if (a === 'type')      return `type  "${entry.text}"`
  if (a === 'longPress') return `longPress  ${entry.target}`
  if (a === 'swipe')     return `swipe ${entry.direction}  ${entry.target}`
  if (a === 'scroll')    return `scroll ${entry.direction}  ${entry.target}`
  if (a === 'dragTo')    return `drag  ${entry.from} → ${entry.to}`
  if (a === 'goBack')    return 'goBack'
  if (a === 'assert')       return `assert ${entry.assertion}  ${entry.target}`
  if (a === 'visualAssert') return `toHaveView("${entry.name}")`
  if (a === 'batch')        return `batch (${(entry.steps as string[])?.length ?? 0} steps)`
  return a
}
