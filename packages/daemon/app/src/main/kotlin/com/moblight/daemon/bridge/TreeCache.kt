package com.moblight.daemon.bridge

import android.util.Log
import com.moblight.daemon.diag.Diagnostics
import com.moblight.daemon.proto.AccessibilityNode
import com.moblight.daemon.proto.AccessibilityTree
import com.moblight.daemon.proto.NodeDiff

/**
 * Server-side cache for the accessibility tree.
 *
 * Lives in the daemon process alongside UiAutomation, so invalidation is
 * authoritative: every AccessibilityEvent that flows through AccessibilityStream
 * calls invalidateAndDiff() before we even walk the tree.
 *
 * Thread safety: dirty is volatile so the invalidate() write is immediately
 * visible to the gRPC dispatcher thread. get() is synchronized so only one
 * tree walk runs at a time.
 */
class TreeCache(private val bridge: UiAutomationBridge) {

    // Safety net: even without an event, re-walk the tree after this many ms.
    // Covers the startup window before streamEvents registers the listener, and
    // any state changes (e.g. button enabled/disabled) that don't fire an event.
    private val MAX_AGE_MS = 1000L

    @Volatile private var dirty = true
    @Volatile private var cachedAt = 0L
    private var cached: AccessibilityTree? = null

    /** Called from the AccessibilityEvent callback thread. */
    fun invalidate() {
        dirty = true
        Diagnostics.emitTreeInvalidated("manual")
    }

    /**
     * Returns the cached tree if it is both clean and younger than MAX_AGE_MS.
     * Otherwise walks the live tree, caches the result, and marks clean.
     */
    @Synchronized fun get(): AccessibilityTree {
        val age = System.currentTimeMillis() - cachedAt
        if (!dirty && age < MAX_AGE_MS && cached != null) return cached!!
        val tree = bridge.getTree()
        cached = tree
        cachedAt = System.currentTimeMillis()
        dirty = false
        return tree
    }

    /**
     * Atomically marks the cache stale, fetches the new tree, and computes a
     * diff against the previous snapshot. Returns an empty list if there was no
     * prior snapshot (first fetch) or if the tree walk fails.
     *
     * Called from AccessibilityStream on every accessibility event so that each
     * streamed UIEvent carries the precise set of node changes.
     */
    @Synchronized fun invalidateAndDiff(): List<NodeDiff> {
        val prev = cached
        dirty = true
        Diagnostics.emitTreeInvalidated("accessibility_event")
        return try {
            val next = get()  // re-fetches because dirty=true; also reentrant-safe
            timedDiff(prev, next)
        } catch (e: Exception) {
            Log.w("moblight", "tree walk failed during invalidateAndDiff", e)
            emptyList()  // emit event without diffs on tree-walk failure
        }
    }

    /**
     * Walks the live tree without flagging the cache dirty up-front, computes
     * a diff against the previous snapshot, and only commits the new snapshot
     * when there is something to commit. Returns an empty list when the tree
     * is unchanged or when no prior snapshot exists.
     *
     * Used by the AccessibilityStream watchdog: a real AccessibilityEvent may
     * arrive concurrently and call invalidateAndDiff(); the softer semantics
     * here avoid stomping on a fresh event-driven snapshot when our walk
     * happens to read the same tree state.
     */
    @Synchronized fun pollAndDiff(): List<NodeDiff> {
        val prev = cached ?: return emptyList()
        return try {
            val next = bridge.getTree()
            val diffs = timedDiff(prev, next)
            if (diffs.isNotEmpty()) {
                Diagnostics.emitTreeInvalidated("poll")
                cached = next
                cachedAt = System.currentTimeMillis()
                dirty = false
            }
            diffs
        } catch (e: Exception) {
            Log.w("moblight", "tree walk failed during pollAndDiff", e)
            emptyList()
        }
    }

    private fun timedDiff(prev: AccessibilityTree?, next: AccessibilityTree): List<NodeDiff> {
        if (!Diagnostics.enabled) return computeDiff(prev, next)
        val t0 = Diagnostics.monoNs()
        val diffs = computeDiff(prev, next)
        val (a, r, c) = diffs.fold(Triple(0, 0, 0)) { acc, d ->
            when (d.kind) {
                NodeDiff.Kind.ADDED   -> Triple(acc.first + 1, acc.second, acc.third)
                NodeDiff.Kind.REMOVED -> Triple(acc.first, acc.second + 1, acc.third)
                NodeDiff.Kind.CHANGED -> Triple(acc.first, acc.second, acc.third + 1)
                else                  -> acc
            }
        }
        Diagnostics.emitDiffProduced(
            added      = a,
            removed    = r,
            changed    = c,
            durationNs = Diagnostics.monoNs() - t0,
            nodeCount  = next.nodesList.size,
        )
        return diffs
    }

    // ── Diff helpers ──────────────────────────────────────────────────────────

    /** Identity key pre-computed by UiAutomationBridge - just read it off. */
    private fun nodeKey(n: AccessibilityNode): String = n.nodeKey

    private fun computeDiff(prev: AccessibilityTree?, next: AccessibilityTree): List<NodeDiff> {
        if (prev == null) return emptyList()

        val oldMap = prev.nodesList.associateBy { nodeKey(it) }
        val newMap = next.nodesList.associateBy { nodeKey(it) }
        val diffs = mutableListOf<NodeDiff>()

        for ((key, oldNode) in oldMap) {
            if (key !in newMap) {
                diffs.add(NodeDiff.newBuilder()
                    .setKind(NodeDiff.Kind.REMOVED)
                    .setKey(key)
                    .setNode(oldNode)
                    .build())
            }
        }

        for ((key, newNode) in newMap) {
            val oldNode = oldMap[key]
            when {
                oldNode == null ->
                    diffs.add(NodeDiff.newBuilder()
                        .setKind(NodeDiff.Kind.ADDED)
                        .setKey(key)
                        .setNode(newNode)
                        .build())
                // Skip nodes whose content hash hasn't changed - no update needed.
                oldNode.contentHash != newNode.contentHash ->
                    diffs.add(NodeDiff.newBuilder()
                        .setKind(NodeDiff.Kind.CHANGED)
                        .setKey(key)
                        .setNode(newNode)
                        .build())
            }
        }

        return diffs
    }
}
