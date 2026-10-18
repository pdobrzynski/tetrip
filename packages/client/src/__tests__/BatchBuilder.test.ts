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

const deleteButtons = [0, 1, 2].map((i) =>
  node({ node_key: `btn:0/${i}`, text: 'Delete', bounds: { left: 0, top: i * 100, right: 100, bottom: i * 100 + 50 } })
)
const stepWait = { wait_for_idle: false, timeout_ms: 5000, quiet_window_ms: 0, conditions: [] }

// ── query locators: resolved by the daemon when the step runs ─────────────────

describe('BatchBuilder with query locators', () => {
  it('tap() sends the query, with .nth() as index', async () => {
    const { sent, locator, batch } = setup({ nodes: deleteButtons })
    await batch()
      .tap(locator({ text: 'Delete' }).nth(2))
      .run()
    expect(sent[0]!.actions[0]).toEqual({
      interact: { query: { text: 'Delete', index: 2 }, tap: true, scroll_into_view: false, wait: stepWait },
    })
  })

  it('without .nth() sends the query with no index (first match)', async () => {
    const { sent, locator, batch } = setup({ nodes: deleteButtons })
    await batch()
      .tap(locator({ text: 'Delete' }))
      .run()
    expect(sent[0]!.actions[0]!.interact!.query).toEqual({ text: 'Delete' })
  })

  it('typeInto() sends the field query, not an index into the client snapshot', async () => {
    // The client cannot know the daemon's editable order once earlier steps change the UI.
    const { sent, locator, batch } = setup({ nodes: [] })
    await batch()
      .typeInto(locator({ resourceId: 'input_password' }), 'pw')
      .run()
    expect(sent[0]!.actions[0]!.interact).toMatchObject({ query: { resource_id: 'input_password' }, type_text: 'pw' })
  })

  it('a step can target an element an earlier step brings on screen', async () => {
    const { sent, locator, batch } = setup({ nodes: [] })
    await batch()
      .tap(locator({ resourceId: 'btn_next' }))
      .longPress(locator({ contentDesc: 'Row on next screen' }))
      .waitVisible(locator({ text: 'Done' }), 1000)
      .waitHidden(locator({ resourceId: 'spinner' }).nth(1), 2000)
      .run({ timeout: 3000 })
    const [tap, longPress, visible, hidden] = sent[0]!.actions
    expect(tap!.interact).toMatchObject({ query: { resource_id: 'btn_next' }, tap: true, wait: { timeout_ms: 3000 } })
    expect(longPress!.interact).toMatchObject({ query: { content_desc: 'Row on next screen' }, long_press: true })
    expect(visible!.wait).toMatchObject({ query: { text: 'Done' }, node_key: '', timeout_ms: 1000 })
    expect(hidden!.wait).toMatchObject({ query: { resource_id: 'spinner', index: 1 }, timeout_ms: 2000 })
  })
})

// ── bounds locators: resolved against the client snapshot ─────────────────────

describe('BatchBuilder with bounds locators', () => {
  const second = { left: 0, top: 100, right: 100, bottom: 150 }

  it('taps the node at those bounds by key', async () => {
    const { sent, locator, batch } = setup({ nodes: deleteButtons })
    await batch()
      .tap(locator({ bounds: second }))
      .run()
    expect(sent[0]!.actions[0]).toEqual({ tap_by_key: { node_key: 'btn:0/1' } })
  })

  it('honours .nth() among bounds matches', async () => {
    const { sent, locator, batch } = setup({ nodes: deleteButtons })
    await batch()
      .tap(locator({ bounds: { left: 0, top: 0, right: 100, bottom: 50, tolerance: 200 } }).nth(2))
      .run()
    expect(sent[0]!.actions[0]).toEqual({ tap_by_key: { node_key: 'btn:0/2' } })
  })

  it('fails instead of falling back to the first match when the nth match is missing', async () => {
    const { sent, locator, batch } = setup({ nodes: deleteButtons })
    const missing = locator({ bounds: second }).nth(5)
    await expect(batch().tap(missing).run({ timeout: 50 })).rejects.toThrow(/element not found.*nth\(5\)/)
    expect(sent).toHaveLength(0)
  })
})

// ── secrets: typed text kept out of the trace's step descriptions ─────────────

describe('BatchBuilder step descriptions', () => {
  function recordSteps(tree: AccessibilityTree) {
    const steps: string[] = []
    const grpc = {
      getTree: () => Promise.resolve(tree),
      batchActions: () => Promise.resolve({ success: true, failed_at: -1, error: '', results: [] }),
    } as unknown as GrpcClient
    const cache = new TreeCache(grpc)
    const waiter = { nextChange: () => new Promise<void>((r) => setTimeout(r, 5)) } as unknown as Waiter
    const batch = new BatchBuilder(cache, waiter, grpc, (e) => {
      if (e.action === 'batch') steps.push(...e.steps)
    })
    const locator = (q: LocatorQuery) => new Locator(q, waiter, cache, grpc)
    return { batch, locator, steps }
  }

  const fields = [
    node({ node_key: 'email:0/0', resource_id: 'input_email', editable: true }),
    node({ node_key: 'password:0/1', resource_id: 'input_password', editable: true, password: true, focused: true }),
  ]

  it('masks text typed into a password field', async () => {
    const { batch, locator, steps } = recordSteps({ nodes: fields })
    await batch
      .typeInto(locator({ resourceId: 'input_email' }), 'user@example.com')
      .typeInto(locator({ resourceId: 'input_password' }), 'hunter2')
      .run()
    expect(steps[0]).toContain('user@example.com')
    expect(steps[1]).not.toContain('hunter2')
    expect(steps[1]).toContain('••••••')
  })

  it('masks typeText() while a password field has focus, and text marked secret', async () => {
    const { batch, locator, steps } = recordSteps({ nodes: fields })
    await batch
      .typeText('hunter2')
      .typeInto(locator({ resourceId: 'input_email' }), 'api-key-123', { secret: true })
      .run()
    expect(steps.join('\n')).not.toMatch(/hunter2|api-key-123/)
  })
})
