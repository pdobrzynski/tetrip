package com.moblight.daemon.bridge

import android.app.UiAutomation
import android.view.accessibility.AccessibilityNodeInfo
import com.moblight.daemon.proto.AccessibilityNode
import com.moblight.daemon.proto.AccessibilityTree
import com.moblight.daemon.proto.Rect

class UiAutomationBridge(private val uiAuto: UiAutomation) {

    fun getTree(): AccessibilityTree {
        val root = uiAuto.rootInActiveWindow
            ?: return AccessibilityTree.getDefaultInstance()
        return AccessibilityTree.newBuilder()
            .addAllNodes(flattenNode(root, path = "0"))
            .build()
    }

    /**
     * DFS traversal that flattens the hierarchy into a list.
     *
     * @param path  position string like "0", "0/2", "0/2/1" — stable across
     *              events as long as the tree structure doesn't change.
     *              Used as the fallback identity key for anonymous nodes.
     */
    private fun flattenNode(node: AccessibilityNodeInfo, path: String): List<AccessibilityNode> {
        val results = mutableListOf<AccessibilityNode>()
        val bounds = android.graphics.Rect()
        node.getBoundsInScreen(bounds)

        val resourceId   = node.viewIdResourceName ?: ""
        val className    = node.className?.toString() ?: ""
        val text         = node.text?.toString() ?: ""
        val contentDesc  = node.contentDescription?.toString() ?: ""
        val visible      = node.isVisibleToUser
        val enabled      = node.isEnabled
        val checked      = node.isChecked
        val focused      = node.isFocused
        val clickable    = node.isClickable
        val editable     = node.isEditable
        val scrollable   = node.isScrollable

        // ── Stable identity key ──────────────────────────────────────────────
        // Prefer the resource ID (set for all Compose testTags and View IDs).
        // Fall back to className + tree path. This is far more stable than
        // className + bounds, which shift on every scroll.
        val nodeKey = if (resourceId.isNotEmpty()) resourceId
                      else "$className:$path"

        // ── Content hash ─────────────────────────────────────────────────────
        // Hash of every field that matters for actionability and display.
        // Including bounds so a node that moved is detected as CHANGED.
        // Used by TreeCache.computeDiff to skip nodes that haven't changed.
        val contentHash = contentHashOf(
            text, contentDesc, className,
            visible, enabled, checked, focused, clickable, editable, scrollable,
            bounds.left, bounds.top, bounds.right, bounds.bottom,
        )

        val proto = AccessibilityNode.newBuilder()
            .setResourceId(resourceId)
            .setClassName(className)
            .setText(text)
            .setContentDesc(contentDesc)
            .setClickable(clickable)
            .setFocused(focused)
            .setBounds(
                Rect.newBuilder()
                    .setLeft(bounds.left).setTop(bounds.top)
                    .setRight(bounds.right).setBottom(bounds.bottom)
            )
            .setVisible(visible)
            .setEnabled(enabled)
            .setChecked(checked)
            .setEditable(editable)
            .setScrollable(scrollable)
            .setNodeKey(nodeKey)
            .setContentHash(contentHash)
            .build()

        results.add(proto)
        for (i in 0 until node.childCount) {
            node.getChild(i)?.let { results.addAll(flattenNode(it, "$path/$i")) }
        }
        return results
    }

    /**
     * Deterministic hash over the fields that describe a node's visible state.
     * Uses the same algorithm as Java's String.hashCode() (31-multiplier polynomial),
     * which is spec-defined and stable across JVM restarts.
     */
    private fun contentHashOf(vararg parts: Any?): Int {
        var h = 1
        for (p in parts) h = h * 31 + (p?.hashCode() ?: 0)
        return h
    }
}
