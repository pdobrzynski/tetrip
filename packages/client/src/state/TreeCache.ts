import { GrpcClient } from '../transport/GrpcClient'

/**
 * Single cached copy of the accessibility tree.
 *
 * - Invalidated whenever a UIEvent arrives (the tree just changed).
 * - Coalesces concurrent get() calls into one in-flight RPC.
 * - Returns the cached snapshot immediately when clean (no RPC).
 *
 * Race-condition handling: if invalidate() is called while a fetch is already
 * in-flight, the cache stays dirty after that fetch completes, so the next
 * get() issues a fresh request rather than serving the now-stale snapshot.
 */
export class TreeCache {
  private snapshot: any | null = null
  private dirty = true
  private pending: Promise<any> | null = null
  private invalidatedDuringFetch = false

  constructor(private readonly grpc: GrpcClient) {}

  /** Mark the cache stale — next get() will re-fetch. */
  invalidate(): void {
    this.dirty = true
    if (this.pending !== null) this.invalidatedDuringFetch = true
  }

  /**
   * Returns the tree. If the cache is clean, no RPC is made.
   * Concurrent callers share the same in-flight request.
   */
  get(): Promise<any> {
    if (!this.dirty && this.snapshot !== null) return Promise.resolve(this.snapshot)
    if (this.pending) return this.pending

    this.invalidatedDuringFetch = false

    this.pending = this.grpc.getTree()
      .then(tree => {
        this.snapshot = tree
        this.pending = null
        // Only mark clean if nobody called invalidate() while we were fetching.
        // If they did, dirty stays true so the next get() fetches again.
        if (!this.invalidatedDuringFetch) this.dirty = false
        return tree
      })
      .catch(err => {
        this.pending = null
        this.dirty = true
        throw err
      })

    return this.pending
  }
}
