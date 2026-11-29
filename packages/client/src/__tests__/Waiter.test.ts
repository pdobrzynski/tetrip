import { describe, it, expect } from 'vitest'
import { EventEmitter } from 'events'
import { Waiter } from '../state/Waiter.js'
import { AppFailureError } from '../session/AppFailure.js'
import type { AppFailure } from '../session/AppFailure.js'
import type { EventStream } from '../session/EventStream.js'
import type { TreeCache } from '../state/TreeCache.js'

function setup() {
  const stream = Object.assign(new EventEmitter(), { failure: null }) as unknown as EventStream
  const cache = { get: () => Promise.resolve({ nodes: [] }) } as unknown as TreeCache
  return { stream, waiter: new Waiter(stream, cache) }
}

const crash = (at = Date.now()): AppFailure => ({
  kind: 'crash',
  packageName: 'com.tetrip.testapp',
  pid: 6824,
  reason: 'java.lang.RuntimeException: boom',
  stacktrace: 'java.lang.RuntimeException: boom\n\tat com.tetrip.testapp.MainActivity.onClick(MainActivity.kt:42)',
  at,
})

describe('Waiter - app failures', () => {
  it('fails a pending wait at once with the crash, not a timeout', async () => {
    const { waiter } = setup()
    const wait = waiter.waitUntil(() => false, 10_000, "locator({ text: 'Home' }).waitFor()")
    waiter.recordAppFailure(crash())
    const err = await wait.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AppFailureError)
    expect((err as Error).message).toMatch(/com\.tetrip\.testapp crashed during .*Home.*RuntimeException: boom/)
    expect((err as Error).message).toContain('MainActivity.kt:42')
  })

  it('fails later waits immediately until the app is relaunched', async () => {
    const { waiter } = setup()
    waiter.recordAppFailure({ ...crash(), kind: 'anr', reason: 'Input dispatching timed out', stacktrace: '' })
    const started = Date.now()
    await expect(waiter.waitUntil(() => true, 10_000)).rejects.toThrow(/stopped responding \(ANR\)/)
    expect(Date.now() - started).toBeLessThan(1000)

    waiter.clearAppFailure()
    await expect(waiter.waitUntil(() => true, 1000)).resolves.toBeUndefined()
  })

  it('appFailureSince() reports only failures at or after the given time', () => {
    const { waiter } = setup()
    expect(waiter.appFailureSince(0)).toBeUndefined()
    waiter.recordAppFailure(crash(1_000))
    expect(waiter.appFailureSince(500)?.pid).toBe(6824)
    expect(waiter.appFailureSince(2_000)).toBeUndefined()
    waiter.clearAppFailure()
    expect(waiter.appFailureSince(500)).toBeUndefined()
  })
})
