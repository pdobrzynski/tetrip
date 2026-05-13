import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Locator } from '../Locator.js'
import type { LocatorQuery } from '../Locator.js'
import type { AccessibilityNode, AccessibilityTree } from '../state/StateDetector.js'
import type { TreeCache } from '../state/TreeCache.js'
import type { Waiter } from '../state/Waiter.js'
import type { GrpcClient } from '../transport/GrpcClient.js'
import { Diagnostics } from '../diag/Diagnostics.js'
import { DiagnosticCategory } from '../generated/device.js'
import type { DiagnosticEvent } from '../generated/device.js'

// These tests run against the process-wide Diagnostics singleton — the same
// instance that Locator/Waiter/BatchBuilder reach into. We toggle it on in
// beforeEach and reset state so each test sees a clean slate without
// breaking other tests that rely on the default (disabled) state.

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

function stubCache(nodes: AccessibilityNode[], version = 1): TreeCache {
  const tree: AccessibilityTree = { nodes }
  return {
    get: () => Promise.resolve(tree),
    query: (q: LocatorQuery) => {
      // Minimal matching: text / resourceId / contentDesc only — enough for
      // these tests. The full algorithm lives in Locator.findNode.
      return nodes.filter((n) => {
        if (q.text !== undefined && n.text !== q.text) return false
        if (q.contentDesc !== undefined && n.content_desc !== q.contentDesc) return false
        if (q.resourceId !== undefined) {
          const id = n.resource_id
          if (id !== q.resourceId && !id.endsWith('/' + q.resourceId)) return false
        }
        return true
      })
    },
    invalidate: () => {},
    editableNodes: () => nodes.filter((n) => n.editable),
    version,
  } as unknown as TreeCache
}

function stubWaiter(): Waiter {
  return {
    waitUntil: vi.fn().mockResolvedValue(undefined),
    nextChange: vi.fn().mockResolvedValue(undefined),
  } as unknown as Waiter
}

function stubGrpc(): GrpcClient {
  return {
    interact: vi.fn().mockResolvedValue({ success: true, error: '', started_at: 0, finished_at: 0 }),
    tap: vi.fn().mockResolvedValue({ success: true, error: '', started_at: 0, finished_at: 0 }),
  } as unknown as GrpcClient
}

let received: DiagnosticEvent[]
let unsubscribe: () => void

beforeEach(() => {
  Diagnostics.clear()
  Diagnostics.setEnabled(true)
  received = []
  unsubscribe = Diagnostics.on((e) => received.push(e))
})

afterEach(() => {
  unsubscribe()
  Diagnostics.clear()
  Diagnostics.setEnabled(false)
})

describe('Locator → Diagnostics', () => {
  it('count() emits LocatorResolved with matched=true when nodes are found', async () => {
    const n = node({ node_key: 'k1', resource_id: 'btn_login', text: 'Log in' })
    const loc = new Locator({ resourceId: 'btn_login' }, stubWaiter(), stubCache([n], 7), stubGrpc())

    await loc.count()

    const events = received.filter((e) => e.category === DiagnosticCategory.DIAG_LOCATOR)
    expect(events).toHaveLength(1)
    expect(events[0]?.locator_resolved?.matched).toBe(true)
    expect(events[0]?.locator_resolved?.tree_version).toBe(7)
    expect(events[0]?.locator_resolved?.query).toContain('resourceId')
  })

  it('isVisible() emits matched=false when nothing matches', async () => {
    const loc = new Locator({ text: 'nope' }, stubWaiter(), stubCache([]), stubGrpc())

    expect(await loc.isVisible()).toBe(false)

    const events = received.filter((e) => e.category === DiagnosticCategory.DIAG_LOCATOR)
    expect(events).toHaveLength(1)
    expect(events[0]?.locator_resolved?.matched).toBe(false)
  })

  it('does not emit when Diagnostics is disabled', async () => {
    Diagnostics.setEnabled(false)
    const n = node({ node_key: 'k1', text: 'Log in' })
    const loc = new Locator({ text: 'Log in' }, stubWaiter(), stubCache([n]), stubGrpc())

    await loc.count()
    await loc.isVisible()
    await loc.isEnabled()

    expect(received).toHaveLength(0)
  })
})

describe('BatchBuilder → Diagnostics', () => {
  it('emits one BatchStep per pending action with shared batch_id', async () => {
    // Skip importing BatchBuilder's full deps; just verify the flow by
    // building a real BatchBuilder against stubs.
    const { BatchBuilder } = await import('../BatchBuilder.js')

    const grpc = {
      batchActions: vi.fn().mockResolvedValue({ success: true, failed_at: -1, error: '', results: [] }),
    } as unknown as GrpcClient

    const builder = new BatchBuilder(stubCache([]), stubWaiter(), grpc)
    builder.tapAt(10, 20).typeText('hello').goBack()
    await builder.run()

    const steps = received.filter((e) => e.category === DiagnosticCategory.DIAG_BATCH)
    expect(steps).toHaveLength(3)
    expect(steps[0]?.batch_step?.index).toBe(0)
    expect(steps[0]?.batch_step?.kind).toBe('tap')
    expect(steps[1]?.batch_step?.kind).toBe('type_text')
    expect(steps[2]?.batch_step?.kind).toBe('go_back')

    // All three share the same batch_id.
    const ids = new Set(steps.map((e) => e.batch_step?.batch_id))
    expect(ids.size).toBe(1)
  })
})
