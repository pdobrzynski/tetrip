import { describe, it, expect, vi } from 'vitest'
import { Locator, normaliseBounds, describeQuery } from '../Locator.js'
import type { LocatorQuery } from '../Locator.js'
import type { AccessibilityNode, AccessibilityTree } from '../state/StateDetector.js'
import { TreeCache } from '../state/TreeCache.js'
import type { Waiter } from '../state/Waiter.js'
import type { GrpcClient } from '../transport/GrpcClient.js'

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
    visible: true,
    enabled: true,
    checked: false,
    editable: false,
    scrollable: false,
    content_hash: 0,
    ...overrides,
  }
}

function stubCache(nodes: AccessibilityNode[]): TreeCache {
  const tree: AccessibilityTree = { nodes }
  return new TreeCache({ getTree: () => Promise.resolve(tree) } as unknown as GrpcClient)
}

/** First node the real matcher (TreeCache.query) returns for `q`. */
async function firstMatch(nodes: AccessibilityNode[], q: LocatorQuery): Promise<AccessibilityNode | undefined> {
  const cache = stubCache(nodes)
  await cache.get()
  return cache.query(q)[0]
}

function stubWaiter(): Waiter {
  return {
    waitUntil: vi.fn().mockResolvedValue(undefined),
    nextChange: vi.fn().mockResolvedValue(undefined),
    appFailureSince: vi.fn().mockReturnValue(undefined),
  } as unknown as Waiter
}

function stubGrpc(overrides: Partial<GrpcClient> = {}): GrpcClient {
  return {
    interact: vi.fn().mockResolvedValue({ success: true, error: '', started_at: 0, finished_at: 0 }),
    tap: vi.fn().mockResolvedValue({ success: true, error: '', started_at: 0, finished_at: 0 }),
    ...overrides,
  } as unknown as GrpcClient
}

function makeLocator(nodes: AccessibilityNode[], query: LocatorQuery, nth?: number): Locator {
  return new Locator(query, stubWaiter(), stubCache(nodes), stubGrpc(), nth)
}

// ── normaliseBounds() ─────────────────────────────────────────────────────────

describe('normaliseBounds()', () => {
  it('right/bottom form passes through unchanged', () => {
    expect(normaliseBounds({ left: 10, top: 20, right: 110, bottom: 70 })).toEqual({
      left: 10,
      top: 20,
      right: 110,
      bottom: 70,
      tolerance: 0,
    })
  })

  it('width/height form is normalised to right/bottom', () => {
    expect(normaliseBounds({ left: 10, top: 20, width: 100, height: 50 })).toEqual({
      left: 10,
      top: 20,
      right: 110,
      bottom: 70,
      tolerance: 0,
    })
  })

  it('tolerance defaults to 0', () => {
    const result = normaliseBounds({ left: 0, top: 0, right: 50, bottom: 50 })
    expect(result.tolerance).toBe(0)
  })

  it('explicit tolerance is preserved', () => {
    const result = normaliseBounds({ left: 0, top: 0, right: 50, bottom: 50, tolerance: 8 })
    expect(result.tolerance).toBe(8)
  })
})

// ── describeQuery() ───────────────────────────────────────────────────────────

describe('describeQuery()', () => {
  it('empty query produces empty field list', () => {
    expect(describeQuery({})).toBe('locator({  })')
  })

  it('text field', () => {
    expect(describeQuery({ text: 'Login' })).toBe("locator({ text: 'Login' })")
  })

  it('resourceId field', () => {
    expect(describeQuery({ resourceId: 'btn_login' })).toBe("locator({ resourceId: 'btn_login' })")
  })

  it('contentDesc field', () => {
    expect(describeQuery({ contentDesc: 'Submit' })).toBe("locator({ contentDesc: 'Submit' })")
  })

  it('className field', () => {
    expect(describeQuery({ className: 'Button' })).toBe("locator({ className: 'Button' })")
  })

  it('bounds field - right/bottom form', () => {
    expect(describeQuery({ bounds: { left: 0, top: 0, right: 100, bottom: 50 } })).toBe(
      'locator({ bounds: (0,0)→(100,50) })'
    )
  })

  it('bounds field - with tolerance', () => {
    expect(describeQuery({ bounds: { left: 0, top: 0, right: 100, bottom: 50, tolerance: 5 } })).toBe(
      'locator({ bounds: (0,0)→(100,50) ±5px })'
    )
  })

  it('multiple fields are joined with commas', () => {
    const result = describeQuery({ text: 'OK', className: 'Button' })
    expect(result).toContain("text: 'OK'")
    expect(result).toContain("className: 'Button'")
  })
})

// ── matching (TreeCache.query) ───────────────────────────────────────────────

describe('locator matching', () => {
  it('returns undefined when tree is empty', async () => {
    expect(await firstMatch([], { text: 'X' })).toBeUndefined()
  })

  it('returns undefined when no node matches', async () => {
    expect(await firstMatch([node({ node_key: 'a', text: 'A' })], { text: 'Z' })).toBeUndefined()
  })

  it('text: exact match only', async () => {
    const n = node({ node_key: 'a', text: 'Login' })
    expect(await firstMatch([n], { text: 'Login' })).toBe(n)
    expect(await firstMatch([n], { text: 'login' })).toBeUndefined()
    expect(await firstMatch([n], { text: 'Log' })).toBeUndefined()
  })

  it('contentDesc: exact match only', async () => {
    const n = node({ node_key: 'a', content_desc: 'Submit button' })
    expect(await firstMatch([n], { contentDesc: 'Submit button' })).toBe(n)
    expect(await firstMatch([n], { contentDesc: 'Submit' })).toBeUndefined()
  })

  it('resourceId: suffix match - short id matches full qualified id', async () => {
    const n = node({ node_key: 'a', resource_id: 'com.example:id/btn_login' })
    expect(await firstMatch([n], { resourceId: 'btn_login' })).toBe(n)
    expect(await firstMatch([n], { resourceId: 'com.example:id/btn_login' })).toBe(n)
    expect(await firstMatch([n], { resourceId: 'btn_other' })).toBeUndefined()
  })

  it('className: case-insensitive partial match', async () => {
    const n = node({ node_key: 'a', class_name: 'android.widget.Button' })
    expect(await firstMatch([n], { className: 'Button' })).toBe(n)
    expect(await firstMatch([n], { className: 'button' })).toBe(n)
    expect(await firstMatch([n], { className: 'BUTTON' })).toBe(n)
    expect(await firstMatch([n], { className: 'widget' })).toBe(n)
    expect(await firstMatch([n], { className: 'TextView' })).toBeUndefined()
  })

  it('multiple fields: all must match (AND semantics)', async () => {
    const a = node({ node_key: 'a', text: 'OK', class_name: 'android.widget.Button' })
    const b = node({ node_key: 'b', text: 'OK', class_name: 'android.widget.TextView' })
    expect(await firstMatch([a, b], { text: 'OK', className: 'Button' })).toBe(a)
    expect(await firstMatch([a, b], { text: 'OK', className: 'TextView' })).toBe(b)
  })

  it('returns the first match at the shallowest level', async () => {
    const a = node({ node_key: 'a', text: 'X' })
    const b = node({ node_key: 'b', text: 'X' })
    expect(await firstMatch([a, b], { text: 'X' })).toBe(a)
  })

  it('bounds: exact match', async () => {
    const a = node({ node_key: 'a', bounds: { left: 10, top: 20, right: 110, bottom: 70 } })
    const b = node({ node_key: 'b', bounds: { left: 0, top: 0, right: 50, bottom: 50 } })
    expect(await firstMatch([a, b], { bounds: { left: 10, top: 20, right: 110, bottom: 70 } })).toBe(a)
  })

  it('bounds: tolerance allows nearby match', async () => {
    const a = node({ node_key: 'a', bounds: { left: 10, top: 20, right: 110, bottom: 70 } })
    expect(await firstMatch([a], { bounds: { left: 12, top: 22, right: 112, bottom: 72, tolerance: 5 } })).toBe(a)
    expect(
      await firstMatch([a], { bounds: { left: 20, top: 30, right: 120, bottom: 80, tolerance: 5 } })
    ).toBeUndefined()
  })
})

// ── Locator.resolveNode() via count() ─────────────────────────────────────────

describe('Locator.count()', () => {
  it('returns 0 when no nodes match', async () => {
    const locator = makeLocator([], { text: 'X' })
    expect(await locator.count()).toBe(0)
  })

  it('returns the number of matching nodes', async () => {
    const nodes = [node({ node_key: 'a', text: 'A' }), node({ node_key: 'b', text: 'A' })]
    const locator = makeLocator(nodes, { text: 'A' })
    expect(await locator.count()).toBe(2)
  })
})

// ── Locator.nth() ─────────────────────────────────────────────────────────────

describe('Locator.nth()', () => {
  it('nth(0) resolves the first match', async () => {
    const a = node({ node_key: 'a', text: 'Item', resource_id: 'a' })
    const b = node({ node_key: 'b', text: 'Item', resource_id: 'b' })
    const locator = makeLocator([a, b], { text: 'Item' }, 0)
    expect(await locator.getAttribute('resourceId')).toBe('a')
  })

  it('nth(1) resolves the second match', async () => {
    const a = node({ node_key: 'a', text: 'Item', resource_id: 'a' })
    const b = node({ node_key: 'b', text: 'Item', resource_id: 'b' })
    const locator = makeLocator([a, b], { text: 'Item' }, 1)
    expect(await locator.getAttribute('resourceId')).toBe('b')
  })

  it('nth(n) out of range returns undefined from getAttribute', async () => {
    const a = node({ node_key: 'a', text: 'Item', resource_id: 'a' })
    const locator = makeLocator([a], { text: 'Item' }, 5)
    expect(await locator.getAttribute('resourceId')).toBeUndefined()
  })
})

// ── Locator.filter() ─────────────────────────────────────────────────────────

describe('Locator.filter()', () => {
  it('adds criteria to the existing query', async () => {
    const a = node({ node_key: 'a', text: 'OK', class_name: 'android.widget.Button', resource_id: 'a' })
    const b = node({ node_key: 'b', text: 'OK', class_name: 'android.widget.TextView', resource_id: 'b' })
    const base = makeLocator([a, b], { text: 'OK' })
    const filtered = base.filter({ className: 'Button' })
    expect(await filtered.count()).toBe(1)
    expect(await filtered.getAttribute('resourceId')).toBe('a')
  })

  it('filter() does not mutate the original locator', async () => {
    const a = node({ node_key: 'a', text: 'OK', class_name: 'android.widget.Button' })
    const b = node({ node_key: 'b', text: 'OK', class_name: 'android.widget.TextView' })
    const base = makeLocator([a, b], { text: 'OK' })
    base.filter({ className: 'Button' })
    expect(await base.count()).toBe(2)
  })
})

// ── Locator.assertUnique() via tap() ─────────────────────────────────────────

describe('Locator assertUnique (via tap)', () => {
  it('throws when query matches more than one element and nthIndex is unset', async () => {
    const a = node({ node_key: 'a', text: 'OK' })
    const b = node({ node_key: 'b', text: 'OK' })
    const locator = makeLocator([a, b], { text: 'OK' })
    await expect(locator.tap()).rejects.toThrow(/matched 2 elements/)
    await expect(locator.tap()).rejects.toThrow(/device\.locator\(\{ text: 'OK' \}\)\.nth\(1\)/)
  })

  it('does not throw when nthIndex is set', async () => {
    const a = node({ node_key: 'a', text: 'OK' })
    const b = node({ node_key: 'b', text: 'OK' })
    const locator = makeLocator([a, b], { text: 'OK' }, 0)
    await expect(locator.tap()).resolves.toBeUndefined()
  })

  it('does not throw when only one element matches', async () => {
    const a = node({ node_key: 'a', text: 'OK' })
    const locator = makeLocator([a], { text: 'OK' })
    await expect(locator.tap()).resolves.toBeUndefined()
  })
})

// ── secrets: typed text kept out of action events (and so out of traces) ─────

describe('Locator.type() action events', () => {
  async function typedText(field: AccessibilityNode, text: string, secret?: boolean): Promise<string | undefined> {
    const cache = stubCache([field])
    await cache.get()
    let recorded: string | undefined
    const locator = new Locator({ resourceId: field.resource_id }, stubWaiter(), cache, stubGrpc(), undefined, (e) => {
      if (e.action === 'type') recorded = e.text
    })
    await locator.type(text, { secret })
    return recorded
  }

  it('records the text typed into an ordinary field', async () => {
    const email = node({ node_key: 'e', resource_id: 'input_email', editable: true })
    expect(await typedText(email, 'user@example.com')).toBe('user@example.com')
  })

  it('masks the text typed into a password field', async () => {
    const password = node({ node_key: 'p', resource_id: 'input_password', editable: true, password: true })
    expect(await typedText(password, 'hunter2')).toBe('••••••')
  })

  it('masks text passed with secret: true', async () => {
    const token = node({ node_key: 't', resource_id: 'input_token', editable: true })
    expect(await typedText(token, 'api-key-123', true)).toBe('••••••')
  })
})

describe('Locator.type() options', () => {
  async function sentRequest(options: Parameters<Locator['type']>[1]) {
    const field = node({ node_key: 'q', resource_id: 'input_search', editable: true })
    const cache = stubCache([field])
    await cache.get()
    const interact = vi.fn().mockResolvedValue({ success: true, error: '', started_at: 0, finished_at: 0 })
    const locator = new Locator(
      { resourceId: 'input_search' },
      stubWaiter(),
      cache,
      stubGrpc({ interact } as Partial<GrpcClient>)
    )
    await locator.type('dune', options)
    return interact.mock.calls[0]![0]
  }

  it('asks the daemon to append and to type key by key', async () => {
    expect(await sentRequest({ append: true, keyDelayMs: 120 })).toMatchObject({
      type_text: 'dune',
      type_append: true,
      key_delay_ms: 120,
    })
  })

  it('sets the text in one step by default', async () => {
    const req = await sentRequest({})
    expect(req.type_append).toBeUndefined()
    expect(req.key_delay_ms).toBeUndefined()
  })

  it('rejects a negative key delay', async () => {
    await expect(sentRequest({ keyDelayMs: -1 })).rejects.toThrow(/keyDelayMs must be 0 or more/)
  })
})

// ── failed gestures surface as errors ─────────────────────────────────────────

describe('gestures the daemon could not deliver', () => {
  const area = { left: 0, top: 0, right: 100, bottom: 50 }
  const notDelivered = { success: false, error: '', started_at: 0, finished_at: 0 }

  function boundsLocator(): Locator {
    const grpc = stubGrpc({
      swipe: vi.fn().mockResolvedValue(notDelivered),
      interact: vi.fn().mockResolvedValue(notDelivered),
    } as Partial<GrpcClient>)
    return new Locator({ bounds: area }, stubWaiter(), stubCache([node({ node_key: 'a', bounds: area })]), grpc)
  }

  it('swipe() throws', async () => {
    await expect(boundsLocator().swipe('left')).rejects.toThrow(/swipe was not delivered/)
  })

  it('scroll() throws', async () => {
    await expect(boundsLocator().scroll({ direction: 'down' })).rejects.toThrow(/scroll was not delivered/)
  })

  it('dragTo() throws', async () => {
    await expect(boundsLocator().dragTo({ left: 0, top: 200, right: 100, bottom: 250 })).rejects.toThrow(
      /drag was not delivered/
    )
  })
})

describe('dragTo', () => {
  const area = { left: 0, top: 0, right: 100, bottom: 50 }
  const done = { success: true, error: '', started_at: 1, finished_at: 2 }

  it('sends the drag to the daemon by key, which waits for the element and the target to stop moving', async () => {
    const interact = vi.fn().mockResolvedValue(done)
    const swipe = vi.fn()
    const grpc = stubGrpc({ interact, swipe } as Partial<GrpcClient>)
    const box = new Locator({ bounds: area }, stubWaiter(), stubCache([node({ node_key: 'a', bounds: area })]), grpc)
    await box.dragTo({ left: 0, top: 200, right: 100, bottom: 250 })
    expect(interact).toHaveBeenCalledWith(
      expect.objectContaining({
        node_key: 'a',
        drag_to: { bounds: { left: 0, top: 200, right: 100, bottom: 250 }, duration_ms: 1000 },
      })
    )
    expect(swipe).not.toHaveBeenCalled()
  })
})
