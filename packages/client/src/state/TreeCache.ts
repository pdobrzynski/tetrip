import { GrpcClient } from '../transport/GrpcClient.js'
import { AccessibilityNode, AccessibilityTree } from './StateDetector.js'
import { LocatorQuery, BoundsQuery, normaliseBounds } from '../Locator.js'
import { NodeDiff, UIEvent } from '../session/EventStream.js'

interface NodeIndex {
  byText: Map<string, AccessibilityNode[]>
  byContentDesc: Map<string, AccessibilityNode[]>
  byResourceId: Map<string, AccessibilityNode[]>
  byClassName: Map<string, AccessibilityNode[]>
  byRoleDescription: Map<string, AccessibilityNode[]>
  editable: AccessibilityNode[]
}

function buildIndex(nodes: AccessibilityNode[]): NodeIndex {
  const byText = new Map<string, AccessibilityNode[]>()
  const byContentDesc = new Map<string, AccessibilityNode[]>()
  const byResourceId = new Map<string, AccessibilityNode[]>()
  const byClassName = new Map<string, AccessibilityNode[]>()
  const byRoleDescription = new Map<string, AccessibilityNode[]>()
  const editable: AccessibilityNode[] = []

  function index(n: AccessibilityNode) {
    if (n.text) push(byText, n.text, n)
    if (n.content_desc) push(byContentDesc, n.content_desc, n)
    if (n.resource_id) push(byResourceId, n.resource_id, n)
    if (n.class_name) push(byClassName, n.class_name.toLowerCase(), n)
    if (n.role_description) push(byRoleDescription, n.role_description.toLowerCase(), n)
    if (n.editable) editable.push(n)
    for (const child of n.children ?? []) index(child)
  }

  for (const n of nodes) index(n)
  return { byText, byContentDesc, byResourceId, byClassName, byRoleDescription, editable }
}

function push(map: Map<string, AccessibilityNode[]>, key: string, node: AccessibilityNode) {
  const arr = map.get(key)
  if (arr) arr.push(node)
  else map.set(key, [node])
}

function matchesBounds(node: AccessibilityNode, q: BoundsQuery): boolean {
  const { left, top, right, bottom, tolerance } = normaliseBounds(q)
  const b = node.bounds
  return (
    Math.abs(b.left - left) <= tolerance &&
    Math.abs(b.top - top) <= tolerance &&
    Math.abs(b.right - right) <= tolerance &&
    Math.abs(b.bottom - bottom) <= tolerance
  )
}

/**
 * Single cached copy of the accessibility tree, with a live index.
 *
 * - Updated directly from diffs streamed by the daemon (no RPC needed when a
 *   NodeDiff list arrives via the event stream).
 * - Falls back to a full getTree() RPC when the snapshot is stale/missing.
 * - Maintains a NodeIndex after every snapshot change so Locator queries are
 *   O(1) instead of O(n) tree scans.
 * - Coalesces concurrent get() calls into one in-flight RPC.
 * - Tracks the daemon's tree version so a missed diff triggers a re-fetch
 *   instead of leaving the snapshot silently out of date.
 * - Reads after an action wait for the stream to deliver the version that
 *   action reported (see requireVersion), so they never see the UI from before it.
 */
export class TreeCache {
  /** How long get() waits for a required version before re-fetching instead. */
  static readonly CATCH_UP_MS = 500

  private snapshot: AccessibilityTree | null = null
  private index: NodeIndex | null = null
  private dirty = true
  private pending: Promise<AccessibilityTree> | null = null
  private invalidatedDuringFetch = false
  private _version = 0
  private treeVersion = 0
  private requiredVersion = 0
  private versionWaiters = new Set<() => void>()

  constructor(private readonly grpc: GrpcClient) {}

  /**
   * Monotonic counter that increments every time the snapshot is replaced
   * (full re-fetch or diff apply). Used by Diagnostics so each
   * `LocatorResolved` event records which tree state the query ran against.
   */
  get version(): number {
    return this._version
  }

  /** Mark the cache stale - next get() will re-fetch via RPC. */
  invalidate(): void {
    this.dirty = true
    if (this.pending !== null) this.invalidatedDuringFetch = true
    this.notifyWaiters()
  }

  /**
   * Record the daemon tree version an action reported. Until the snapshot
   * reaches it, get() waits for the stream to deliver it (up to CATCH_UP_MS,
   * then re-fetches). 0 means the daemon has no version to offer.
   */
  requireVersion(version: number): void {
    if (version > this.requiredVersion) this.requiredVersion = version
  }

  /**
   * Apply a streamed event. Its diffs are applied only when they start from
   * this snapshot's daemon version. An event the snapshot already covers is
   * ignored; any other version means an update was missed, so the cache is
   * invalidated and the next get() re-fetches.
   */
  applyEvent(event: Pick<UIEvent, 'diffs' | 'base_version' | 'tree_version'>): void {
    const diffs = event.diffs ?? []
    if (!this.snapshot || !event.tree_version) {
      // No snapshot yet, or a daemon that doesn't version its stream.
      if (diffs.length > 0) this.applyDiffs(diffs)
      return
    }
    if (event.tree_version <= this.treeVersion) return
    if (event.base_version !== this.treeVersion) {
      this.invalidate()
      return
    }
    this.applyDiffs(diffs)
    this.treeVersion = event.tree_version
    this.notifyWaiters()
  }

  /**
   * Apply a diff list from the daemon's event stream, patching the local
   * snapshot in-place and rebuilding the index. No RPC is needed.
   * Falls back to invalidate() if the snapshot is not yet initialised.
   * Does not clear a pending invalidate() - the next get() still re-fetches.
   */
  applyDiffs(diffs: NodeDiff[]): void {
    if (!this.snapshot) {
      this.invalidate()
      return
    }
    if (diffs.length === 0) return

    const nodeMap = new Map<string, AccessibilityNode>()
    for (const n of this.snapshot.nodes) nodeMap.set(n.node_key, n)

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

    this.setSnapshot({ nodes: Array.from(nodeMap.values()), version: this.snapshot.version })
  }

  /**
   * Returns the tree. If the snapshot is clean, no RPC is made.
   * Concurrent callers share the same in-flight request.
   * The index is always up to date after this resolves.
   */
  get(): Promise<AccessibilityTree> {
    if (!this.dirty && this.snapshot !== null) {
      if (this.treeVersion >= this.requiredVersion) return Promise.resolve(this.snapshot)
      return this.catchUp()
    }
    if (this.pending) return this.pending

    this.invalidatedDuringFetch = false

    this.pending = this.grpc
      .getTree()
      .then((tree: AccessibilityTree) => {
        this.setSnapshot(tree)
        this.treeVersion = tree.version ?? 0
        this.dirty = false
        this.pending = null
        if (this.invalidatedDuringFetch) this.dirty = true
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

    if (q.text !== undefined) {
      pool = intersect(pool, idx.byText.get(q.text) ?? [])
    }
    if (q.contentDesc !== undefined) {
      pool = intersect(pool, idx.byContentDesc.get(q.contentDesc) ?? [])
    }
    if (q.resourceId !== undefined) {
      const byId: AccessibilityNode[] = []
      for (const [id, nodes] of idx.byResourceId) {
        if (id === q.resourceId || id.endsWith('/' + q.resourceId)) byId.push(...nodes)
      }
      pool = intersect(pool, byId)
    }
    if (q.name !== undefined) {
      const byName = new Set([...(idx.byText.get(q.name) ?? []), ...(idx.byContentDesc.get(q.name) ?? [])])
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
    if (q.role !== undefined) {
      const lc = q.role.toLowerCase()
      const byRole: AccessibilityNode[] = []
      for (const [cn, nodes] of idx.byClassName) {
        if (cn.includes(lc)) byRole.push(...nodes)
      }
      const exact = idx.byRoleDescription.get(lc)
      if (exact) byRole.push(...exact)
      pool = intersect(pool, byRole)
    }

    if (q.bounds !== undefined) {
      const src = pool ?? this.snapshot.nodes
      pool = src.filter((n) => matchesBounds(n, q.bounds!))
    }

    return pool ?? this.snapshot.nodes
  }

  /**
   * Resolves with get() once the snapshot reaches requiredVersion or is
   * invalidated. If neither happens within CATCH_UP_MS (lost event, restarted
   * daemon), the requirement is dropped and the tree re-fetched - a fresh
   * walk is always newer than the action that set it.
   */
  private catchUp(): Promise<AccessibilityTree> {
    return new Promise((resolve, reject) => {
      const settle = () => {
        clearTimeout(timer)
        this.versionWaiters.delete(check)
        this.get().then(resolve, reject)
      }
      const check = () => {
        if (this.dirty || this.treeVersion >= this.requiredVersion) settle()
      }
      const timer = setTimeout(() => {
        this.requiredVersion = 0
        this.invalidate()
      }, TreeCache.CATCH_UP_MS)
      this.versionWaiters.add(check)
    })
  }

  private notifyWaiters(): void {
    for (const check of [...this.versionWaiters]) check()
  }

  /** All editable nodes in tree order - used by Locator.type() to find nth index. */
  editableNodes(): AccessibilityNode[] {
    return this.index?.editable ?? []
  }

  private setSnapshot(tree: AccessibilityTree): void {
    this.snapshot = tree
    this.index = buildIndex(tree.nodes)
    this._version++
  }
}

/**
 * Intersection of a running candidate pool and a new set.
 * If pool is null (no filter applied yet) the new set becomes the pool.
 */
function intersect(pool: AccessibilityNode[] | null, candidates: AccessibilityNode[]): AccessibilityNode[] {
  if (pool === null) return candidates
  const set = new Set(candidates)
  return pool.filter((n) => set.has(n))
}
