import type { TraceAdapter, TraceMeta, UINode } from './adapter'
import type { Step } from '../types'
import type { DiagnosticsBundle } from '../diag-types'
import { fetchTrace, fetchDiagnostics, buildSteps } from '../api'

export class JsonTraceAdapter implements TraceAdapter {
  private steps: Step[] = []
  private meta: TraceMeta | null = null
  private diagnostics: DiagnosticsBundle | null = null

  constructor(private readonly traceName: string) {}

  async load(): Promise<void> {
    // Trace is the must-have; diagnostics is best-effort. We resolve both
    // in parallel and tolerate a missing diagnostics file (204 → null).
    const [entries, diag] = await Promise.all([
      fetchTrace(this.traceName),
      fetchDiagnostics(this.traceName).catch(() => null),
    ])

    const metaEntry = entries.find((e) => e.kind === 'meta')
    if (metaEntry && metaEntry.kind === 'meta') {
      this.meta = {
        test: metaEntry.test,
        status: metaEntry.status,
        duration: metaEntry.duration,
        retries: metaEntry.retries,
      }
    }
    this.steps = buildSteps(entries, this.traceName)
    this.diagnostics = diag
  }

  getMeta(): TraceMeta | null {
    return this.meta
  }

  getSteps(): Step[] {
    return this.steps
  }

  getScreenshotUrl(stepIndex: number): string | null {
    return this.steps[stepIndex]?.ssUrl ?? null
  }

  getNodes(_stepIndex: number): UINode[] {
    return []
  }

  getDiagnostics(): DiagnosticsBundle | null {
    return this.diagnostics
  }
}
