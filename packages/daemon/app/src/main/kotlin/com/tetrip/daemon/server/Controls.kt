package com.tetrip.daemon.server

import com.tetrip.daemon.proto.AccessibilityNode

/** The control a node belongs to - the same rule as the client's Locator.controlOf. */
object Controls {

    /**
     * The node a screen reader stops on: [node] itself when screen-reader-focusable,
     * else its nearest screen-reader-focusable ancestor. Compose marks the node that
     * merges its children (clickable, toggleable, selectable, ...), so a disabled
     * button's icon reports enabled while the button does not. [node] when no node
     * says so (view-based apps).
     */
    fun controlOf(nodes: List<AccessibilityNode>, node: AccessibilityNode): AccessibilityNode {
        if (node.screenReaderFocusable) return node
        val path = pathOf(node)
        return nodes.filter { it.screenReaderFocusable && path.startsWith(pathOf(it) + "/") }
            .maxByOrNull { pathOf(it).length }
            ?: node
    }

    /** Tree path of a node: the part of its key after the last ':' (e.g. "w12/3/1"). */
    private fun pathOf(n: AccessibilityNode) = n.nodeKey.substringAfterLast(':')
}
