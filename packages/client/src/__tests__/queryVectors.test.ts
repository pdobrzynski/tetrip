import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { TreeCache } from '../state/TreeCache.js'
import type { LocatorQuery } from '../Locator.js'
import type { AccessibilityNode } from '../state/StateDetector.js'
import type { GrpcClient } from '../transport/GrpcClient.js'

// The locator matching contract shared with the daemon's QueryMatcher tests.
const vectors = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../../testdata/query-vectors.json', import.meta.url)), 'utf-8')
) as {
  trees: Record<string, Array<Partial<AccessibilityNode> & { node_key: string }>>
  cases: Array<{ tree: string; query: Record<string, string | number>; expect: string[] }>
}

function node(fields: Partial<AccessibilityNode> & { node_key: string }): AccessibilityNode {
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
    ...fields,
  }
}

/** The wire-format query (QueryLocator field names) as a client LocatorQuery plus nth index. */
function toLocatorQuery(q: Record<string, string | number>): { query: LocatorQuery; index?: number } {
  const query: LocatorQuery = {}
  if (q.resource_id !== undefined) query.resourceId = String(q.resource_id)
  if (q.text !== undefined) query.text = String(q.text)
  if (q.content_desc !== undefined) query.contentDesc = String(q.content_desc)
  if (q.class_name !== undefined) query.className = String(q.class_name)
  if (q.name !== undefined) query.name = String(q.name)
  if (q.role !== undefined) query.role = String(q.role)
  return { query, ...(q.index !== undefined && { index: Number(q.index) }) }
}

describe('query vectors (shared with the daemon)', () => {
  for (const c of vectors.cases) {
    it(`${c.tree}: ${JSON.stringify(c.query)}`, async () => {
      const nodes = vectors.trees[c.tree]!.map(node)
      const cache = new TreeCache({ getTree: () => Promise.resolve({ nodes }) } as unknown as GrpcClient)
      await cache.get()
      const { query, index } = toLocatorQuery(c.query)
      const all = cache.query(query).map((n) => n.node_key)
      expect(index === undefined ? all : all.slice(index, index + 1)).toEqual(c.expect)
    })
  }
})
