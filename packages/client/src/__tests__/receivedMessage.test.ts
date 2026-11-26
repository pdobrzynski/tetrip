import { describe, it, expect, vi } from 'vitest'
import { Locator } from '../Locator.js'
import { expect as tetripExpect } from '../expect.js'
import type { AccessibilityNode, AccessibilityTree } from '../state/StateDetector.js'
import { TreeCache } from '../state/TreeCache.js'
import type { Waiter } from '../state/Waiter.js'
import type { GrpcClient } from '../transport/GrpcClient.js'

function node(overrides: Partial<AccessibilityNode> & { node_key: string }): AccessibilityNode {
  return {
    resource_id: '',
    class_name: '',
    text: '',
    content_desc: '',
    clickable: false,
    focused: false,
    bounds: { left: 0, top: 0, right: 100, bottom: 50 },
    children: [],
    visible: true,
    enabled: true,
    checked: false,
    editable: false,
    scrollable: false,
    content_hash: 0,
    ...overrides,
  }
}

/** A locator over `nodes` whose waits time out the way Waiter's do. */
async function locatorOver(nodes: AccessibilityNode[], resourceId: string): Promise<Locator> {
  const tree: AccessibilityTree = { nodes }
  const grpc = { getTree: () => Promise.resolve(tree) }
  const cache = new TreeCache(grpc as unknown as GrpcClient)
  await cache.get()
  const waiter = {
    waitUntil: vi.fn((_p: unknown, timeout: number, label: string) =>
      Promise.reject(new Error(`Timed out after ${timeout}ms\n\n  ${label}`))
    ),
  } as unknown as Waiter
  return new Locator({ resourceId }, waiter, cache, grpc as unknown as GrpcClient)
}

describe('assertion failure messages', () => {
  it('show the text the element had', async () => {
    const label = await locatorOver(
      [node({ node_key: 'status:w1/0', resource_id: 'status', text: 'Loading' })],
      'status'
    )
    const err = await tetripExpect(label)
      .toHaveText('Done', { timeout: 10 })
      .catch((e: Error) => e)
    expect((err as Error).message).toContain('toHaveText("Done")')
    expect((err as Error).message).toContain('Received: text "Loading", content description "" (visible, enabled)')
  })

  it('say when no element matched', async () => {
    const missing = await locatorOver([], 'status')
    const err = await tetripExpect(missing)
      .toBeVisible({ timeout: 10 })
      .catch((e: Error) => e)
    expect((err as Error).message).toContain('Received: no element matches')
  })

  it('keep password text out', async () => {
    const field = await locatorOver(
      [node({ node_key: 'pw:w1/0', resource_id: 'pw', text: 'hunter2', password: true })],
      'pw'
    )
    const err = await tetripExpect(field)
      .toHaveText('x', { timeout: 10 })
      .catch((e: Error) => e)
    expect((err as Error).message).not.toContain('hunter2')
  })
})
