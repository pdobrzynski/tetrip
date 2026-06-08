import { describe, it, expect } from 'vitest'
import { TreeCache } from '../state/TreeCache.js'
import type { GrpcClient } from '../transport/GrpcClient.js'
import type { AccessibilityNode, AccessibilityTree } from '../state/StateDetector.js'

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

function tree(...nodes: AccessibilityNode[]): AccessibilityTree {
  return { nodes }
}

function stubGrpc(result: AccessibilityTree | (() => Promise<AccessibilityTree>)): GrpcClient {
  return {
    getTree: typeof result === 'function' ? result : () => Promise.resolve(result),
  } as unknown as GrpcClient
}

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: Error) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

// ── applyDiffs ────────────────────────────────────────────────────────────────

describe('TreeCache.applyDiffs()', () => {
  it('ADDED: new node appears in subsequent query()', async () => {
    const initial = node({ node_key: 'a', text: 'A' })
    const added = node({ node_key: 'b', text: 'B' })
    const cache = new TreeCache(stubGrpc(tree(initial)))
    await cache.get()

    cache.applyDiffs([{ kind: 'ADDED', key: 'b', node: added }])
    const result = cache.query({ text: 'B' })
    expect(result).toHaveLength(1)
    expect(result[0]!.text).toBe('B')
  })

  it('REMOVED: deleted node no longer appears in query()', async () => {
    const a = node({ node_key: 'a', text: 'A' })
    const b = node({ node_key: 'b', text: 'B' })
    const cache = new TreeCache(stubGrpc(tree(a, b)))
    await cache.get()

    cache.applyDiffs([{ kind: 'REMOVED', key: 'b', node: b }])
    expect(cache.query({ text: 'B' })).toHaveLength(0)
    expect(cache.query({ text: 'A' })).toHaveLength(1)
  })

  it('CHANGED: node properties update in place', async () => {
    const original = node({ node_key: 'x', text: 'original' })
    const updated = node({ node_key: 'x', text: 'updated' })
    const cache = new TreeCache(stubGrpc(tree(original)))
    await cache.get()

    cache.applyDiffs([{ kind: 'CHANGED', key: 'x', node: updated }])
    expect(cache.query({ text: 'original' })).toHaveLength(0)
    expect(cache.query({ text: 'updated' })).toHaveLength(1)
  })

  it('before first snapshot: falls back to invalidate (next get() refetches)', async () => {
    let callCount = 0
    const grpc = {
      getTree: () => {
        callCount++
        return Promise.resolve(tree(node({ node_key: 'a' })))
      },
    } as unknown as GrpcClient
    const cache = new TreeCache(grpc)

    cache.applyDiffs([{ kind: 'ADDED', key: 'a', node: node({ node_key: 'a' }) }])
    expect(callCount).toBe(0) // no RPC yet

    await cache.get() // should trigger RPC because cache is dirty
    expect(callCount).toBe(1)
  })

  it('empty diff list is a no-op - tree unchanged', async () => {
    const a = node({ node_key: 'a', text: 'A' })
    const cache = new TreeCache(stubGrpc(tree(a)))
    await cache.get()

    cache.applyDiffs([])
    expect(cache.query({ text: 'A' })).toHaveLength(1)
  })
})

// ── concurrent invalidation during fetch ─────────────────────────────────────

describe('TreeCache.get() - concurrent invalidation', () => {
  it('cache stays dirty when invalidate() fires while RPC is in-flight', async () => {
    const { promise, resolve } = deferred<AccessibilityTree>()
    let callCount = 0
    const grpc = {
      getTree: () => {
        callCount++
        return promise
      },
    } as unknown as GrpcClient
    const cache = new TreeCache(grpc)

    const firstGet = cache.get() // starts RPC
    cache.invalidate() // fires while RPC is in-flight
    resolve(tree(node({ node_key: 'a' })))
    await firstGet

    // The cache is still dirty because invalidate() was called mid-flight
    const secondGet = cache.get()
    await secondGet
    expect(callCount).toBe(2) // a second RPC was needed
  })

  it('concurrent get() calls share one RPC', async () => {
    const { promise, resolve } = deferred<AccessibilityTree>()
    let callCount = 0
    const grpc = {
      getTree: () => {
        callCount++
        return promise
      },
    } as unknown as GrpcClient
    const cache = new TreeCache(grpc)

    const [r1, r2, r3] = await Promise.all([
      (resolve(tree(node({ node_key: 'a' }))), cache.get()),
      cache.get(),
      cache.get(),
    ])
    expect(callCount).toBe(1)
    expect(r1).toBe(r2)
    expect(r2).toBe(r3)
  })

  it('second get() uses cache when not dirty', async () => {
    let callCount = 0
    const grpc = {
      getTree: () => {
        callCount++
        return Promise.resolve(tree(node({ node_key: 'a' })))
      },
    } as unknown as GrpcClient
    const cache = new TreeCache(grpc)

    await cache.get()
    await cache.get()
    expect(callCount).toBe(1)
  })
})

// ── query() ───────────────────────────────────────────────────────────────────

describe('TreeCache.query()', () => {
  it('empty query returns all nodes', async () => {
    const a = node({ node_key: 'a', text: 'A' })
    const b = node({ node_key: 'b', text: 'B' })
    const cache = new TreeCache(stubGrpc(tree(a, b)))
    await cache.get()
    expect(cache.query({})).toHaveLength(2)
  })

  it('text: exact match', async () => {
    const a = node({ node_key: 'a', text: 'Login' })
    const b = node({ node_key: 'b', text: 'Login screen' })
    const cache = new TreeCache(stubGrpc(tree(a, b)))
    await cache.get()
    const result = cache.query({ text: 'Login' })
    expect(result).toHaveLength(1)
    expect(result[0]!.node_key).toBe('a')
  })

  it('contentDesc: exact match', async () => {
    const a = node({ node_key: 'a', content_desc: 'Submit button' })
    const cache = new TreeCache(stubGrpc(tree(a)))
    await cache.get()
    expect(cache.query({ contentDesc: 'Submit button' })).toHaveLength(1)
    expect(cache.query({ contentDesc: 'Submit' })).toHaveLength(0)
  })

  it('resourceId: suffix match - short id matches full qualified id', async () => {
    const a = node({ node_key: 'a', resource_id: 'com.example:id/btn_login' })
    const cache = new TreeCache(stubGrpc(tree(a)))
    await cache.get()
    expect(cache.query({ resourceId: 'btn_login' })).toHaveLength(1)
    expect(cache.query({ resourceId: 'com.example:id/btn_login' })).toHaveLength(1)
    expect(cache.query({ resourceId: 'btn_other' })).toHaveLength(0)
  })

  it('className: case-insensitive partial match', async () => {
    const a = node({ node_key: 'a', class_name: 'android.widget.Button' })
    const cache = new TreeCache(stubGrpc(tree(a)))
    await cache.get()
    expect(cache.query({ className: 'Button' })).toHaveLength(1)
    expect(cache.query({ className: 'button' })).toHaveLength(1)
    expect(cache.query({ className: 'BUTTON' })).toHaveLength(1)
    expect(cache.query({ className: 'TextView' })).toHaveLength(0)
  })

  it('name: matches text OR contentDesc', async () => {
    const a = node({ node_key: 'a', text: 'Dashboard' })
    const b = node({ node_key: 'b', content_desc: 'Dashboard' })
    const c = node({ node_key: 'c', text: 'Other' })
    const cache = new TreeCache(stubGrpc(tree(a, b, c)))
    await cache.get()
    const result = cache.query({ name: 'Dashboard' })
    expect(result).toHaveLength(2)
    const keys = result.map((n) => n.node_key)
    expect(keys).toContain('a')
    expect(keys).toContain('b')
  })

  it('multiple fields: intersection narrows the candidate set', async () => {
    const a = node({ node_key: 'a', text: 'OK', class_name: 'android.widget.Button' })
    const b = node({ node_key: 'b', text: 'OK', class_name: 'android.widget.TextView' })
    const cache = new TreeCache(stubGrpc(tree(a, b)))
    await cache.get()
    const result = cache.query({ text: 'OK', className: 'Button' })
    expect(result).toHaveLength(1)
    expect(result[0]!.node_key).toBe('a')
  })

  it('returns empty array before first get()', () => {
    const cache = new TreeCache(stubGrpc(tree()))
    expect(cache.query({})).toHaveLength(0)
  })

  it('bounds: exact match', async () => {
    const a = node({ node_key: 'a', bounds: { left: 10, top: 20, right: 110, bottom: 70 } })
    const b = node({ node_key: 'b', bounds: { left: 0, top: 0, right: 50, bottom: 50 } })
    const cache = new TreeCache(stubGrpc(tree(a, b)))
    await cache.get()
    const result = cache.query({ bounds: { left: 10, top: 20, right: 110, bottom: 70 } })
    expect(result).toHaveLength(1)
    expect(result[0]!.node_key).toBe('a')
  })

  it('bounds: width/height form normalised to right/bottom', async () => {
    const a = node({ node_key: 'a', bounds: { left: 10, top: 20, right: 110, bottom: 70 } })
    const cache = new TreeCache(stubGrpc(tree(a)))
    await cache.get()
    expect(cache.query({ bounds: { left: 10, top: 20, width: 100, height: 50 } })).toHaveLength(1)
  })

  it('bounds: tolerance allows nearby matches', async () => {
    const a = node({ node_key: 'a', bounds: { left: 10, top: 20, right: 110, bottom: 70 } })
    const cache = new TreeCache(stubGrpc(tree(a)))
    await cache.get()
    expect(cache.query({ bounds: { left: 12, top: 22, right: 112, bottom: 72, tolerance: 5 } })).toHaveLength(1)
    expect(cache.query({ bounds: { left: 20, top: 30, right: 120, bottom: 80, tolerance: 5 } })).toHaveLength(0)
  })
})
