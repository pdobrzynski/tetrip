package com.moblight.daemon.bridge

import android.util.Log
import com.moblight.daemon.diag.Diagnostics
import com.moblight.daemon.proto.AccessibilityNode
import com.moblight.daemon.proto.AccessibilityTree
import com.moblight.daemon.proto.NodeDiff

/**
 * Diffs to stream to the client: they transform the tree at [baseVersion]
 * into the tree at [treeVersion]. Equal versions mean nothing changed.
 */
data class TreeDelta(
    val diffs: List<NodeDiff>,
    val baseVersion: Int,
    val treeVersion: Int,
)

/**
 * Server-side cache for the accessibility tree.
 *
 * Holds two snapshots with different jobs:
 *  - [cached]  - the freshest walk, used for daemon-side lookups (interact,
 *                batch waits). Any code path may refresh it.
 *  - [streamed] - the tree the client was last told about (via GetTree or a
 *                streamed delta). Only [snapshotForClient], [invalidateAndDiff]
 *                and [pollAndDiff] advance it, and every advance either returns
 *                the tree to the client or produces the delta that gets streamed.
 *
 * Keeping them apart means a lookup walk can never swallow a change before it
 * is diffed and streamed. [version] numbers each [streamed] state so the client
 * can detect a missed delta and re-fetch.
 *
 * Thread safety: dirty is volatile so the invalidate() write is immediately
 * visible to the gRPC dispatcher thread. All tree walks are synchronized.
 */
class TreeCache(private val bridge: UiAutomationBridge) {

    // Safety net: even without an event, re-walk the tree after this many ms.
    // Covers the startup window before streamEvents registers the listener, and
    // any state changes (e.g. button enabled/disabled) that don't fire an event.
    private val MAX_AGE_MS = 1000L

    @Volatile private var dirty = true
    @Volatile private var cachedAt = 0L
    private var cached: AccessibilityTree? = null

    private var streamed: AccessibilityTree? = null
    private var version = 0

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
        return walk()
    }

    /**
     * Walks the live tree and makes it the client's new baseline. Streamed
     * deltas from here on are relative to the returned snapshot's version.
     */
    @Synchronized fun snapshotForClient(): AccessibilityTree {
        val tree = walk()
        streamed = tree
        version++
        return tree.toBuilder().setVersion(version).build()
    }

    /**
     * Walks the live tree and diffs it against the last streamed snapshot.
     * Called from AccessibilityStream on every (debounced) accessibility event.
     * Returns an empty delta if there is no baseline yet or the walk fails.
     */
    @Synchronized fun invalidateAndDiff(): TreeDelta {
        Diagnostics.emitTreeInvalidated("accessibility_event")
        return try {
            advance(walk())
        } catch (e: Exception) {
            Log.w("moblight", "tree walk failed during invalidateAndDiff", e)
            TreeDelta(emptyList(), version, version)
        }
    }

    /**
     * Watchdog variant of [invalidateAndDiff]: catches tree changes that no
     * AccessibilityEvent fired for. Does nothing until a client has a baseline.
     */
    @Synchronized fun pollAndDiff(): TreeDelta {
        if (streamed == null) return TreeDelta(emptyList(), version, version)
        return try {
            val delta = advance(walk())
            if (delta.diffs.isNotEmpty()) Diagnostics.emitTreeInvalidated("poll")
            delta
        } catch (e: Exception) {
            Log.w("moblight", "tree walk failed during pollAndDiff", e)
            TreeDelta(emptyList(), version, version)
        }
    }

    private fun walk(): AccessibilityTree {
        val tree = bridge.getTree()
        cached = tree
        cachedAt = System.currentTimeMillis()
        dirty = false
        return tree
    }

    /** Diffs [next] against the streamed baseline and moves the baseline forward. */
    private fun advance(next: AccessibilityTree): TreeDelta {
        val prev = streamed
        val base = version
        if (prev == null) {
            streamed = next
            version++
            return TreeDelta(emptyList(), base, version)
        }
        val diffs = timedDiff(prev, next)
        if (diffs.isEmpty()) return TreeDelta(diffs, base, base)
        streamed = next
        version++
        return TreeDelta(diffs, base, version)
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
