import { EventStream } from '../session/EventStream.js'
import { AccessibilityTree } from './StateDetector.js'
import { TreeCache } from './TreeCache.js'
import { Diagnostics } from '../diag/Diagnostics.js'

export class Waiter {
  constructor(
    private stream: EventStream,
    private treeCache: TreeCache
  ) {}

  async waitUntil(
    predicate: (tree: AccessibilityTree) => boolean,
    timeout: number,
    label?: string,
    stack?: string
  ): Promise<void> {
    const waitId = Diagnostics.enabled ? Diagnostics.nextWaitId() : ''
    const t0 = Diagnostics.enabled ? Diagnostics.monoNs() : 0
    if (Diagnostics.enabled) {
      Diagnostics.emitWaitStarted({
        wait_id: waitId,
        kind: 'client_predicate',
        target: label ?? '',
        timeout_ms: timeout,
      })
    }

    return new Promise((resolve, reject) => {
      let done = false

      const finish = (err?: Error) => {
        if (done) return
        done = true
        clearTimeout(timer)
        this.stream.off('event', onEvent)
        if (Diagnostics.enabled) {
          Diagnostics.emitWaitResolved({
            wait_id: waitId,
            success: !err,
            reason: err ? 'timeout' : 'matched',
            duration_ns: Diagnostics.monoNs() - t0,
          })
        }
        if (err) reject(err)
        else resolve()
      }

      const timer = setTimeout(() => {
        const message = label ? `Timed out after ${timeout}ms\n\n  ${label}` : `Timed out after ${timeout}ms`
        const err = new Error(message)
        if (stack) err.stack = `${message}\n${stack}`
        finish(err)
      }, timeout)

      const onEvent = async () => {
        if (done) return
        const tree = await this.treeCache.get()
        if (predicate(tree)) finish()
      }

      this.stream.on('event', onEvent)
      onEvent()
    })
  }

  /**
   * Resolves on the next UI event, or after `fallbackMs` if none fires.
   * Used by waitForActionable to avoid sleeping a fixed interval.
   */
  nextChange(fallbackMs: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(t)
        this.stream.off('event', done)
        resolve()
      }
      const t = setTimeout(done, fallbackMs)
      this.stream.once('event', done)
    })
  }
}
