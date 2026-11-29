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

    /** Whether [container] scrolls left/right (see scrollsOnlySideways), so a drag moves along x. */
    fun scrollsSideways(container: AccessibilityNode): Boolean = scrollsOnlySideways(container)

    /**
     * Whether [target] is pressed against the edge of [container] that content
     * enters from while scrolling [forward] (the bottom, or the right): it is
     * still coming in, and a drag goes on. Against the other edge it has gone
     * past, and the drag stops - the target is shown whole afterwards (see clippedEdge).
     */
    fun clippedAtLeading(target: AccessibilityNode, container: AccessibilityNode, horizontal: Boolean, forward: Boolean): Boolean {
        if (target.nodeKey == container.nodeKey) return false
        val t = target.bounds
        val c = container.bounds
        val (tStart, tEnd, cStart, cEnd) =
            if (horizontal) listOf(t.left, t.right, c.left, c.right) else listOf(t.top, t.bottom, c.top, c.bottom)
        return if (forward) tEnd >= cEnd && tStart > cStart else tStart <= cStart && tEnd < cEnd
    }

    /**
     * How far [container]'s content has to move to show [target], a node of it
     * that is off screen: positive forward (content up or left), negative back.
     * Null when the target is not wholly past an edge - it is partly shown, or
     * its position says nothing.
     *
     * A node off screen reports where it starts on the side away from the
     * container (a row below: its top), but its other edge clipped to what is
     * shown. So only that side is used: a target below is brought to a quarter
     * in from the top, one above to a quarter in from the bottom, leaving room
     * for a target of any height up to three quarters of the container.
     */
    fun distanceToShow(target: AccessibilityNode, container: AccessibilityNode, horizontal: Boolean): Float? {
        val t = target.bounds
        val c = container.bounds
        // A node with no position at all (not laid out) reports all zeros.
        if (t.left == 0 && t.top == 0 && t.right == 0 && t.bottom == 0) return null
        val (tStart, tEnd) = if (horizontal) t.left to t.right else t.top to t.bottom
        val (cStart, cEnd) = if (horizontal) c.left to c.right else c.top to c.bottom
        val extent = cEnd - cStart
        return when {
            tStart >= cEnd -> tStart - (cStart + extent * 0.25f)
            tEnd <= cStart -> tEnd - (cEnd - extent * 0.25f)
            else -> null
        }
    }

    /**
     * How far to move [container]'s content so [target] - just brought into view,
     * against the edge it came in from ([fromForward]: from the bottom or right)
     * - sits a quarter in, with what surrounds it on screen too. Signed as
     * [distanceToShow]; 0 when it is there already, or nothing can move safely.
     *
     * Never more than the content is known to reach past that edge: a node of
     * the container starting beyond it proves the content goes at least that
     * far. A drag past the content's end would stretch the list, and while the
     * stretch springs back the list takes the next touch to stop it.
     */
    fun distanceToPlace(
        nodes: List<AccessibilityNode>,
        target: AccessibilityNode,
        container: AccessibilityNode,
        horizontal: Boolean,
        fromForward: Boolean,
    ): Float {
        fun start(n: AccessibilityNode) = if (horizontal) n.bounds.left else n.bounds.top
        fun end(n: AccessibilityNode) = if (horizontal) n.bounds.right else n.bounds.bottom
        val cStart = start(container)
        val cEnd = end(container)
        val quarter = (cEnd - cStart) * 0.25f
        val inside = pathOf(container) + "/"
        val content = nodes.filter { pathOf(it).startsWith(inside) }
        return if (fromForward) {
            val wanted = start(target) - (cStart + quarter)
            val known = content.maxOfOrNull { start(it) - cEnd }?.coerceAtLeast(0) ?: 0
            minOf(wanted, known - 1f).coerceAtLeast(0f)
        } else {
            val wanted = (cEnd - quarter) - end(target)
            val known = content.maxOfOrNull { cStart - end(it) }?.coerceAtLeast(0) ?: 0
            -minOf(wanted, known - 1f).coerceAtLeast(0f)
        }
    }

    /**
     * Where each node inside [container] is: equal for two walks when its
     * content did not move between them.
     */
    fun contentOf(nodes: List<AccessibilityNode>, container: AccessibilityNode): List<String> {
        val inside = pathOf(container) + "/"
        return nodes.filter { pathOf(it).startsWith(inside) }
            .map { with(it.bounds) { "${it.nodeKey}@$left,$top,$right,$bottom" } }
    }

    /** A screen area, in pixels. */
    data class Box(val left: Int, val top: Int, val right: Int, val bottom: Int) {
        fun contains(x: Float, y: Float) = x >= left && x < right && y >= top && y < bottom
    }

    /** A straight finger path, from (x1, y1) to (x2, y2). */
    data class Lane(val x1: Float, val y1: Float, val x2: Float, val y2: Float)

    /**
     * A finger path that scrolls [container] [forward] by dragging its content,
     * or null when none is safe. Only where the finger goes down matters: Android
     * sends the rest of the gesture to whatever took that touch. So the start
     * point must be on the container itself, with nothing above it there:
     *  - no window stacked above ([covered]: a dialog, the keyboard, a system bar)
     *    and no node of a window listed before the container's (topmost first);
     *  - no node of its own window drawn after it (a later sibling of it or of an
     *    ancestor: a bottom bar or a button floating over the list);
     *  - not within [marginPx] of the display's edges, where a touch starts the
     *    system's back or home gesture.
     * Tries the middle of the container first, then shorter strokes and points
     * off-centre, before giving up.
     */
    fun dragLane(
        nodes: List<AccessibilityNode>,
        container: AccessibilityNode,
        forward: Boolean,
        display: Box,
        covered: List<Box>,
        marginPx: Int,
    ): Lane? {
        val horizontal = scrollsOnlySideways(container)
        val c = container.bounds
        val (mainStart, mainEnd) = if (horizontal) c.left to c.right else c.top to c.bottom
        val (crossStart, crossEnd) = if (horizontal) c.top to c.bottom else c.left to c.right
        val (displayMainStart, displayMainEnd) = if (horizontal) display.left to display.right else display.top to display.bottom
        val (displayCrossStart, displayCrossEnd) = if (horizontal) display.top to display.bottom else display.left to display.right
        val extent = (mainEnd - mainStart).toFloat()
        if (extent <= 0f) return null

        val index = nodes.indexOfFirst { it.nodeKey == container.nodeKey }
        val containerPath = pathOf(container)
        val window = containerPath.substringBefore('/')
        val above = nodes.withIndex().filter { (i, n) ->
            val path = pathOf(n)
            n.visible && area(n) > 0 && !isSelfOrAncestor(path, containerPath) && !isSelfOrAncestor(containerPath, path) &&
                if (path.substringBefore('/') == window) index in 0 until i else index < 0 || i < index
        }.map { it.value.bounds.let { b -> Box(b.left, b.top, b.right, b.bottom) } }

        fun free(x: Float, y: Float) =
            Box(c.left, c.top, c.right, c.bottom).contains(x, y) &&
                x >= display.left + marginPx && x < display.right - marginPx &&
                y >= display.top + marginPx && y < display.bottom - marginPx &&
                covered.none { it.contains(x, y) } && above.none { it.contains(x, y) }

        for (cross in CROSS_FRACTIONS) {
            val crossAt = crossStart + (crossEnd - crossStart) * cross
            if (crossAt < displayCrossStart + marginPx || crossAt >= displayCrossEnd - marginPx) continue
            for ((from, to) in STROKES) {
                // Content moves the way the finger does: forward, the finger goes up (or left).
                val start = mainStart + extent * (if (forward) from else 1f - from)
                val end = (mainStart + extent * (if (forward) to else 1f - to))
                    .coerceIn(displayMainStart + marginPx.toFloat(), displayMainEnd - marginPx - 1f)
                if (kotlin.math.abs(end - start) < extent * MIN_STROKE) continue
                val lane = if (horizontal) Lane(start, crossAt, end, crossAt) else Lane(crossAt, start, crossAt, end)
                if (free(lane.x1, lane.y1)) return lane
            }
        }
        return null
    }

    /** Across the container: its middle, then a quarter in from either side. */
    private val CROSS_FRACTIONS = listOf(0.5f, 0.25f, 0.75f)

    /**
     * Along it, where a forward stroke starts and ends, as fractions from the top
     * (or left) - a backward one is mirrored. Longest first.
     */
    private val STROKES = listOf(0.85f to 0.1f, 0.7f to 0.1f, 0.5f to 0.1f)

    /** A stroke shorter than this share of the container is not worth a drag. */
    private const val MIN_STROKE = 0.3f

    private fun isSelfOrAncestor(candidate: String, path: String) =
        path == candidate || path.startsWith("$candidate/")

    private fun area(n: AccessibilityNode): Long =
        (n.bounds.right - n.bounds.left).toLong() * (n.bounds.bottom - n.bounds.top).toLong()
}
