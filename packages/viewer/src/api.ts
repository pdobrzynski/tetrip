import type { ActionTraceEntry, IndexEntry, Step, TraceEntry } from './types'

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

export function actionLabel(entry: ActionTraceEntry): string {
  switch (entry.action) {
    case 'tap':          return `tap  ${entry.target}`
    case 'type':         return `type  "${entry.text}"`
    case 'longPress':    return `longPress  ${entry.target}`
    case 'swipe':        return `swipe ${entry.direction}  ${entry.target}`
    case 'scroll':       return `scroll ${entry.direction}  ${entry.target}`
    case 'dragTo':       return `drag  ${entry.from} → ${entry.to}`
    case 'goBack':       return 'goBack'
    case 'assert':       return `assert ${entry.assertion}  ${entry.target}`
    case 'visualAssert': return `toHaveView("${entry.name}")`
    case 'batch':        return `batch (${entry.steps.length} steps)`
  }
}
