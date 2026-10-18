import { EventStream, StreamFailure, describeStreamFailure } from '../session/EventStream.js'
import { AccessibilityTree } from './StateDetector.js'
import { TreeCache } from './TreeCache.js'
import { Diagnostics } from '../diag/Diagnostics.js'
import { AppFailure, AppFailureError } from '../session/AppFailure.js'

export class Waiter {
  private activeFailure: AppFailure | null = null
  private readonly failureListeners = new Set<(failure: AppFailure) => void>()

  constructor(
    private stream: EventStream,
    private treeCache: TreeCache
  ) {}

  /**
   * Records a crash or ANR of the app under test. Pending waits fail with it at
   * once, and so does every later wait until the app is relaunched
   * (clearAppFailure) - nothing on screen can change while it is gone.
   */
  recordAppFailure(failure: AppFailure): void {
    this.activeFailure = failure
    for (const listener of [...this.failureListeners]) listener(failure)
  }

  /** The app was relaunched: waits run normally again. */
  clearAppFailure(): void {
    this.activeFailure = null
  }

  /** The app-under-test failure received at or after `since` (epoch ms), if one is active. */
  appFailureSince(since: number): AppFailure | undefined {
    return this.activeFailure && this.activeFailure.at >= since ? this.activeFailure : undefined
  }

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
        this.stream.off('failure', onFailure)
        this.failureListeners.delete(onAppFailure)
        if (Diagnostics.enabled) {
          Diagnostics.emitWaitResolved({
            wait_id: waitId,
            success: !err,
            reason: err instanceof AppFailureError ? 'app_failure' : err ? 'timeout' : 'matched',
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
        try {
          const tree = await this.treeCache.get()
          if (predicate(tree)) finish()
        } catch (err) {
          const cause = err instanceof Error ? err : new Error(String(err))
          const message = label ? `${label} failed: ${cause.message}` : cause.message
          const wrapped = new Error(message, { cause })
          if (stack) wrapped.stack = `${message}\n${stack}`
          finish(wrapped)
        }
      }

      // No more events will arrive once the stream has failed - report why
      // instead of waiting out the timeout.
      const onFailure = (failure: StreamFailure) => {
        const reason = describeStreamFailure(failure)
        const message = label ? `${reason}\n\n  ${label}` : reason
        const err = new Error(message)
        if (stack) err.stack = `${message}\n${stack}`
        finish(err)
      }

      const onAppFailure = (failure: AppFailure) => {
        const err = new AppFailureError(failure, label)
        if (stack)
          err.stack = `${err.message}
${stack}`
        finish(err)
      }

      if (this.activeFailure) return onAppFailure(this.activeFailure)
      this.failureListeners.add(onAppFailure)
      this.stream.on('event', onEvent)
      this.stream.on('failure', onFailure)
      void onEvent().then(() => {
        if (!done && this.stream.failure) onFailure(this.stream.failure)
      })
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
