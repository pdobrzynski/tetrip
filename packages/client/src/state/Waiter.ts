import { EventStream, UIEvent } from '../session/EventStream'
import { AccessibilityNode, AccessibilityTree } from './StateDetector'
import { TreeCache } from './TreeCache'

export class Waiter {
  constructor(private stream: EventStream, private treeCache: TreeCache) {}

  async waitUntil(
    predicate: (tree: AccessibilityTree) => boolean,
    timeout: number,
    label?: string  // e.g. "expect(locator({ text: 'Dashboard' })).toBeVisible()"
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      let done = false

      const finish = (err?: Error) => {
        if (done) return
        done = true
        clearTimeout(timer)
        clearInterval(poll)
        this.stream.off('event', onEvent)
        err ? reject(err) : resolve()
      }

      // On timeout: fetch one last snapshot so the error shows what was on screen.
      const timer = setTimeout(async () => {
        try {
          this.treeCache.invalidate()
          const tree = await this.treeCache.get()
          const texts = collectVisible(tree.nodes)
        } catch { /* treeCache.get() can fail if daemon disconnected */ }

        const headline = label
          ? `Timed out after ${timeout}ms\n\n  ${label}`
          : `waitUntil timed out after ${timeout}ms`

        finish(new Error(headline))
      }, timeout)

      // Read from cache — valid after an event has applied a diff.
      const checkCached = async () => {
        if (done) return
        const tree = await this.treeCache.get()
        if (predicate(tree)) finish()
      }

      // Always fetch fresh — safety net for missed events or eventless state changes
      // (e.g. a button becoming enabled without firing an accessibility event).
      const checkFresh = async () => {
        if (done) return
        this.treeCache.invalidate()
        const tree = await this.treeCache.get()
        if (predicate(tree)) finish()
      }

      // Device.ts registers its 'event' listener before Waiter does, so applyDiffs()
      // has already run by the time onEvent fires — the cache is current, no settle needed.
      // Skip the predicate check entirely when the event carried no diffs: the tree
      // didn't change, so the result would be identical to the previous check.
      const onEvent = (event: UIEvent) => {
        if (event.diffs !== undefined && event.diffs.length === 0) return
        checkCached()
      }

      // 500 ms polling fallback — catches cases where an event was missed entirely.
      const poll = setInterval(checkFresh, 500)

      this.stream.on('event', onEvent)
      checkFresh()
    })
  }

  /**
   * Resolves on the next UI event, or after `fallbackMs` if none fires.
   * Used by waitForActionable to avoid sleeping a fixed interval.
   */
  nextChange(fallbackMs: number): Promise<void> {
    return new Promise(resolve => {
      const done = () => { clearTimeout(t); this.stream.off('event', done); resolve() }
      const t = setTimeout(done, fallbackMs)
      this.stream.once('event', done)
    })
  }
}

function collectVisible(nodes: AccessibilityNode[]): string[] {
  const out: string[] = []
  for (const n of nodes) {
    if (n.visible && n.text) out.push(n.text)
    out.push(...collectVisible(n.children ?? []))
  }
  return out
}
