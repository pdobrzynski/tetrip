package com.moblight.daemon.bridge

import com.moblight.daemon.proto.AccessibilityTree

/**
 * Server-side cache for the accessibility tree.
 *
 * Lives in the daemon process alongside UiAutomation, so invalidation is
 * authoritative: every AccessibilityEvent that flows through AccessibilityStream
 * calls invalidate() before we even walk the tree.
 *
 * Thread safety: dirty is volatile so the invalidate() write is immediately
 * visible to the gRPC dispatcher thread. get() is synchronized so only one
 * tree walk runs at a time.
 */
class TreeCache(private val bridge: UiAutomationBridge) {

    // Safety net: even without an event, re-walk the tree after this many ms.
    // Covers the startup window before streamEvents registers the listener, and
    // any state changes (e.g. button enabled/disabled) that don't fire an event.
    private val MAX_AGE_MS = 300L

    @Volatile private var dirty = true
    @Volatile private var cachedAt = 0L
    private var cached: AccessibilityTree? = null

    /** Called from the AccessibilityEvent callback thread. */
    fun invalidate() {
        dirty = true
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
}
