package com.moblight.daemon.server

import com.moblight.daemon.proto.AccessibilityNode

/** Picks the container to scroll when looking for, or scrolling at, a node. */
object ScrollTargets {

    /**
     * The nearest scrollable ancestor of [target] (or [target] itself), so a
     * carousel above a list does not get scrolled in its place. Without a
     * target - e.g. a lazy-list item that is not composed yet - or without a
     * scrollable ancestor, the largest visible scrollable on screen.
     */
    fun containerFor(nodes: List<AccessibilityNode>, target: AccessibilityNode?): AccessibilityNode? {
        if (target != null) {
            val path = pathOf(target)
            nodes.filter { it.scrollable && isSelfOrAncestor(pathOf(it), path) }
                .maxByOrNull { pathOf(it).length }
                ?.let { return it }
        }
        return nodes.filter { it.scrollable && it.visible }.maxByOrNull { area(it) }
    }

    /** Tree path of a node: the part of its key after the last ':' (e.g. "w12/3/1"). */
    private fun pathOf(n: AccessibilityNode) = n.nodeKey.substringAfterLast(':')

    /**
     * The edge of its scroll [container] that [target] is pressed against: 1 the
     * bottom (scroll forward to bring it in), -1 the top (scroll back), 0 neither.
     * A node's bounds are clipped to what is on screen, so one flush with an edge
     * is probably cut off there - a tap on its visible sliver can miss.
     */
    fun clippedEdge(target: AccessibilityNode, container: AccessibilityNode): Int {
        if (target.nodeKey == container.nodeKey) return 0
        val t = target.bounds
        val c = container.bounds
        return when {
            t.bottom >= c.bottom && t.top > c.top -> 1
            t.top <= c.top && t.bottom < c.bottom -> -1
            else -> 0
        }
    }

    private fun isSelfOrAncestor(candidate: String, path: String) =
        path == candidate || path.startsWith("$candidate/")

    private fun area(n: AccessibilityNode): Long =
        (n.bounds.right - n.bounds.left).toLong() * (n.bounds.bottom - n.bounds.top).toLong()
}
