import { GrpcClient } from '../transport/GrpcClient'
import { AccessibilityNode, AccessibilityTree } from './StateDetector'
import { LocatorQuery } from '../Locator'
import { NodeDiff } from '../session/EventStream'

// ── Index ─────────────────────────────────────────────────────────────────────

interface NodeIndex {
  byText:        Map<string, AccessibilityNode[]>
  byContentDesc: Map<string, AccessibilityNode[]>
  byResourceId:  Map<string, AccessibilityNode[]>  // keyed by full resource_id
  byClassName:   Map<string, AccessibilityNode[]>  // keyed by lowercased class_name
  editable:      AccessibilityNode[]               // all editable nodes, in tree order
}

function buildIndex(nodes: AccessibilityNode[]): NodeIndex {
  const byText        = new Map<string, AccessibilityNode[]>()
  const byContentDesc = new Map<string, AccessibilityNode[]>()
  const byResourceId  = new Map<string, AccessibilityNode[]>()
  const byClassName   = new Map<string, AccessibilityNode[]>()
  const editable: AccessibilityNode[] = []

  function index(n: AccessibilityNode) {
    if (n.text)         push(byText,        n.text, n)
    if (n.content_desc) push(byContentDesc, n.content_desc, n)
    if (n.resource_id)  push(byResourceId,  n.resource_id, n)
    if (n.class_name)   push(byClassName,   n.class_name.toLowerCase(), n)
    if (n.editable)     editable.push(n)
    for (const child of n.children ?? []) index(child)
  }

  for (const n of nodes) index(n)
  return { byText, byContentDesc, byResourceId, byClassName, editable }
}

function push(map: Map<string, AccessibilityNode[]>, key: string, node: AccessibilityNode) {
  const arr = map.get(key)
  if (arr) arr.push(node)
  else map.set(key, [node])
}

// ── Matching (mirrors Locator.matches, kept in sync) ──────────────────────────

function matchesBounds(
  node: AccessibilityNode,
  q: LocatorQuery['bounds'] & {}
): boolean {
  const tolerance = (q as any).tolerance ?? 0
  const b = node.bounds
  const left   = (q as any).left
  const top    = (q as any).top
  const right  = 'right'  in q ? (q as any).right  : left  + (q as any).width
  const bottom = 'bottom' in q ? (q as any).bottom : top   + (q as any).height
  return (
    Math.abs(b.left   - left)   <= tolerance &&
    Math.abs(b.top    - top)    <= tolerance &&
    Math.abs(b.right  - right)  <= tolerance &&
    Math.abs(b.bottom - bottom) <= tolerance
  )
}

// ── TreeCache ─────────────────────────────────────────────────────────────────

/**
 * Single cached copy of the accessibility tree, with a live index.
 *
 * - Updated directly from diffs streamed by the daemon (no RPC needed when a
 *   NodeDiff list arrives via the event stream).
 * - Falls back to a full getTree() RPC when the snapshot is stale/missing.
 * - Maintains a NodeIndex after every snapshot change so Locator queries are
 *   O(1) instead of O(n) tree scans.
 * - Coalesces concurrent get() calls into one in-flight RPC.
 */
export class TreeCache {
  private snapshot: AccessibilityTree | null = null
  private index:    NodeIndex | null = null
  private dirty = true
  private pending: Promise<AccessibilityTree> | null = null
  private invalidatedDuringFetch = false

  constructor(private readonly grpc: GrpcClient) {}

  // ── Mutation ──────────────────────────────────────────────────────────────

  /** Mark the cache stale — next get() will re-fetch via RPC. */
  invalidate(): void {
    this.dirty = true
    if (this.pending !== null) this.invalidatedDuringFetch = true
  }

  /**
   * Apply a diff list from the daemon's event stream, patching the local
   * snapshot in-place and rebuilding the index. No RPC is needed.
   * Falls back to invalidate() if the snapshot is not yet initialised.
   */
  applyDiffs(diffs: NodeDiff[]): void {
    if (!this.snapshot) {
      this.invalidate()
      return
    }
    if (diffs.length === 0) return

    const nodeMap = new Map<string, AccessibilityNode>()
    for (const n of this.snapshot.nodes) nodeMap.set(nodeKey(n), n)

    for (const diff of diffs) {
      switch (diff.kind) {
        case 'ADDED':
        case 'CHANGED':
          nodeMap.set(diff.key, diff.node)
          break
        case 'REMOVED':
          nodeMap.delete(diff.key)
          break
      }
    }

    this.setSnapshot({ nodes: Array.from(nodeMap.values()) })
  }

  // ── Reads ─────────────────────────────────────────────────────────────────

  /**
   * Returns the tree. If the snapshot is clean, no RPC is made.
   * Concurrent callers share the same in-flight request.
   * The index is always up to date after this resolves.
   */
  get(): Promise<AccessibilityTree> {
    if (!this.dirty && this.snapshot !== null) return Promise.resolve(this.snapshot)
    if (this.pending) return this.pending

    this.invalidatedDuringFetch = false

    this.pending = this.grpc.getTree()
      .then((tree: AccessibilityTree) => {
        this.setSnapshot(tree)
        this.pending = null
        if (!this.invalidatedDuringFetch) this.dirty = false
        return this.snapshot!
      })
      .catch((err: unknown) => {
        this.pending = null
        this.dirty = true
        throw err
      })

    return this.pending
  }

  /**
   * Return all nodes matching the query, using the index for O(1) or near-O(1)
   * lookups. Call get() first to ensure the snapshot is up to date.
   *
   * Multiple query fields narrow the candidate set through intersection.
   * Bounds queries are applied as a post-filter (no spatial index).
   */
  query(q: LocatorQuery): AccessibilityNode[] {
    if (!this.snapshot || !this.index) return []
    const idx = this.index
    let pool: AccessibilityNode[] | null = null

    // Exact-match indexes — most selective, applied first.
    if (q.text !== undefined) {
      pool = intersect(pool, idx.byText.get(q.text) ?? [])
    }
    if (q.contentDesc !== undefined) {
      pool = intersect(pool, idx.byContentDesc.get(q.contentDesc) ?? [])
    }
    if (q.resourceId !== undefined) {
      // Suffix match across all resource IDs — still faster than a full scan.
      const byId: AccessibilityNode[] = []
      for (const [id, nodes] of idx.byResourceId) {
        if (id.endsWith(q.resourceId)) byId.push(...nodes)
      }
      pool = intersect(pool, byId)
    }
    if (q.name !== undefined) {
      // name matches text OR contentDesc
      const byName = new Set([
        ...(idx.byText.get(q.name) ?? []),
        ...(idx.byContentDesc.get(q.name) ?? []),
      ])
      pool = intersect(pool, Array.from(byName))
    }
    if (q.className !== undefined) {
      const lc = q.className.toLowerCase()
      const byCn: AccessibilityNode[] = []
      for (const [cn, nodes] of idx.byClassName) {
        if (cn.includes(lc)) byCn.push(...nodes)
      }
      pool = intersect(pool, byCn)
    }

    // Bounds: no index, apply as post-filter.
    if (q.bounds !== undefined) {
      const src = pool ?? this.snapshot.nodes
      pool = src.filter(n => matchesBounds(n, q.bounds!))
    }

    return pool ?? this.snapshot.nodes
  }

  /** All editable nodes in tree order — used by Locator.type() to find nth index. */
  editableNodes(): AccessibilityNode[] {
    return this.index?.editable ?? []
  }

  // ── Private ───────────────────────────────────────────────────────────────

  private setSnapshot(tree: AccessibilityTree): void {
    this.snapshot = tree
    this.index    = buildIndex(tree.nodes)
    this.dirty    = false
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function nodeKey(n: AccessibilityNode): string {
  return n.node_key || n.resource_id ||
    `${n.class_name}@${n.bounds?.left},${n.bounds?.top},${n.bounds?.right},${n.bounds?.bottom}`
}

/**
 * Intersection of a running candidate pool and a new set.
 * If pool is null (no filter applied yet) the new set becomes the pool.
 */
function intersect(
  pool: AccessibilityNode[] | null,
  candidates: AccessibilityNode[]
): AccessibilityNode[] {
  if (pool === null) return candidates
  const set = new Set(candidates)
  return pool.filter(n => set.has(n))
}
