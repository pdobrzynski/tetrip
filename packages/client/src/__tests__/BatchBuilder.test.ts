import { describe, it, expect } from 'vitest'
import { BatchBuilder } from '../BatchBuilder.js'
import { Locator } from '../Locator.js'
import type { LocatorQuery } from '../Locator.js'
import { TreeCache } from '../state/TreeCache.js'
import type { AccessibilityNode, AccessibilityTree } from '../state/StateDetector.js'
import type { Waiter } from '../state/Waiter.js'
import type { BatchRequest, GrpcClient } from '../transport/GrpcClient.js'

// ── helpers ───────────────────────────────────────────────────────────────────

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

/** Fake GrpcClient that serves `tree` and records every BatchRequest it receives. */
function setup(tree: AccessibilityTree) {
  const sent: BatchRequest[] = []
  const grpc = {
    getTree: () => Promise.resolve(tree),
    batchActions: (req: BatchRequest) => {
      sent.push(req)
      return Promise.resolve({ success: true, failed_at: -1, error: '', results: [] })
    },
  } as unknown as GrpcClient
  const cache = new TreeCache(grpc)
  const waiter = { nextChange: () => new Promise<void>((r) => setTimeout(r, 5)) } as unknown as Waiter
  const locator = (q: LocatorQuery) => new Locator(q, waiter, cache, grpc)
  const batch = () => new BatchBuilder(cache, waiter, grpc)
  return { sent, locator, batch }
}

const deleteButtons = [0, 1, 2].map((i) => node({ node_key: `btn:0/${i}`, text: 'Delete' }))
const fields = [0, 1, 2].map((i) =>
  node({ node_key: `field:0/${i}`, class_name: 'android.widget.EditText', editable: true })
)

// ── .nth() ────────────────────────────────────────────────────────────────────

describe('BatchBuilder with .nth()', () => {
  it('tap() targets the nth match, not the first', async () => {
    const { sent, locator, batch } = setup({ nodes: deleteButtons })
    await batch()
      .tap(locator({ text: 'Delete' }).nth(2))
      .run()
    expect(sent[0]!.actions[0]).toEqual({ tap_by_key: { node_key: 'btn:0/2' } })
  })

  it('longPress() and waitVisible() target the nth match', async () => {
    const { sent, locator, batch } = setup({ nodes: deleteButtons })
    await batch()
      .longPress(locator({ text: 'Delete' }).nth(1))
      .waitVisible(locator({ text: 'Delete' }).nth(2), 1000)
      .run()
    expect(sent[0]!.actions[0]).toEqual({ long_press_by_key: { node_key: 'btn:0/1' } })
    expect(sent[0]!.actions[1]!.wait!.node_key).toBe('btn:0/2')
  })

  it('typeInto() sends the editable index of the nth match', async () => {
    const { sent, locator, batch } = setup({ nodes: fields })
    await batch()
      .typeInto(locator({ className: 'EditText' }).nth(1), 'x')
      .run()
    expect(sent[0]!.actions[0]).toEqual({ type_nth: { index: 1, text: 'x' } })
  })

  it('fails instead of falling back to the first match when the nth match is missing', async () => {
    const { sent, locator, batch } = setup({ nodes: deleteButtons })
    const missing = locator({ resourceId: 'btn', text: 'Delete' }).nth(5)
    await expect(batch().tap(missing).run({ timeout: 50 })).rejects.toThrow(/element not found/)
    expect(sent).toHaveLength(0)
  })

  it('without .nth() still targets the first match', async () => {
    const { sent, locator, batch } = setup({ nodes: deleteButtons })
    await batch()
      .tap(locator({ text: 'Delete' }))
      .run()
    expect(sent[0]!.actions[0]).toEqual({ tap_by_key: { node_key: 'btn:0/0' } })
  })
})
