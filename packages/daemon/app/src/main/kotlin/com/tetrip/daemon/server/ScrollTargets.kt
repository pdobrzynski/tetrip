package com.tetrip.daemon.server

import com.tetrip.daemon.proto.AccessibilityNode

/** Picks the container to scroll when looking for, or scrolling at, a node. */
object ScrollTargets {

    /**
     * The nearest visible scrollable ancestor of [target] (or [target] itself),
     * so a carousel above a list does not get scrolled in its place, and a row
     * scrolled out of sight scrolls the list around it first. Without a
     * target - e.g. a lazy-list item that is not composed yet - or without such
     * an ancestor, the largest visible scrollable on screen that scrolls
     * vertically, the innermost of equal ones: a pager wrapping a list has the
     * list's bounds, and scrolling it turns the page instead.
     */
    fun containerFor(nodes: List<AccessibilityNode>, target: AccessibilityNode?): AccessibilityNode? {
        if (target != null) {
            val path = pathOf(target)
            nodes.filter { it.scrollable && it.visible && isSelfOrAncestor(pathOf(it), path) }
                .maxByOrNull { pathOf(it).length }
                ?.let { return it }
        }
        val visible = nodes.filter { it.scrollable && it.visible }
        return visible.filterNot { scrollsOnlySideways(it) }.ifEmpty { visible }
            .maxWithOrNull(compareBy<AccessibilityNode>({ area(it) }, { depth(it) }))
    }

    /** Tree path of a node: the part of its key after the last ':' (e.g. "w12/3/1"). */
    private fun pathOf(n: AccessibilityNode) = n.nodeKey.substringAfterLast(':')

    private fun depth(n: AccessibilityNode) = pathOf(n).count { it == '/' }

    /**
     * A pager or horizontal list: it offers left/right scroll or page actions
     * but no up/down ones (Compose, ScrollView-based views), or is a
     * ViewPager / HorizontalScrollView, which offer only forward/backward.
     */
    private fun scrollsOnlySideways(n: AccessibilityNode): Boolean {
        val actions = n.actionsList
        if (actions.any { it in VERTICAL_ACTIONS }) return false
        return actions.any { it in HORIZONTAL_ACTIONS } ||
            n.className.contains("ViewPager") ||
            n.className.endsWith("HorizontalScrollView")
    }

    private val VERTICAL_ACTIONS = setOf("scrollUp", "scrollDown", "pageUp", "pageDown")
    private val HORIZONTAL_ACTIONS = setOf("scrollLeft", "scrollRight", "pageLeft", "pageRight")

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
