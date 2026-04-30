import type { TraceAdapter, TraceMeta, UINode } from './adapter'
import type { Step } from '../types'
import { fetchTrace, buildSteps } from '../api'

export class JsonTraceAdapter implements TraceAdapter {
  private steps: Step[] = []
  private meta: TraceMeta | null = null

  constructor(private readonly traceName: string) {}

  async load(): Promise<void> {
    const entries = await fetchTrace(this.traceName)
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
}
