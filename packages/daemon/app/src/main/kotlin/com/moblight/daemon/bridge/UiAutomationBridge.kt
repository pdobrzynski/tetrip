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
     * @param path  position string like "0", "0/2", "0/2/1" - stable across
     *              events as long as the tree structure doesn't change.
     *              Used as the fallback identity key for anonymous nodes.
     */
    private fun flattenNode(node: AccessibilityNodeInfo, path: String): List<AccessibilityNode> {
        val results = mutableListOf<AccessibilityNode>()
        val bounds = android.graphics.Rect()
        node.getBoundsInScreen(bounds)

        val resourceId    = node.viewIdResourceName ?: ""
        val className     = node.className?.toString() ?: ""
        val text          = node.text?.toString() ?: ""
        val contentDesc   = node.contentDescription?.toString() ?: ""
        val hint          = node.hintText?.toString() ?: ""
        val packageName   = node.packageName?.toString() ?: ""
        val visible       = node.isVisibleToUser
        val enabled       = node.isEnabled
        val checked       = node.isChecked
        val focused       = node.isFocused
        val clickable     = node.isClickable
        val longClickable = node.isLongClickable
        val focusable     = node.isFocusable
        val selected      = node.isSelected
        val checkable     = node.isCheckable
        val editable      = node.isEditable
        val scrollable    = node.isScrollable
        val password      = node.isPassword
        val actions       = node.actionList.map { actionName(it) }
        // Populated by Compose semantics, AppCompat, and ViewCompat.setAccessibilityDelegate.
        // Stored under this extras key (the same one androidx uses) on all supported API levels.
        val roleDescription = node.extras
            ?.getCharSequence("AccessibilityNodeInfo.roleDescription")
            ?.toString()
            ?: ""

        // ── Stable identity key ──────────────────────────────────────────────
        // Always include the tree path so repeated resource IDs (Compose list
        // items sharing a testTag, RecyclerView rows) stay distinguishable in
        // diff maps. Falls back to className + path for anonymous nodes.
        val nodeKey = if (resourceId.isNotEmpty()) "$resourceId:$path"
                      else "$className:$path"

        // ── Content hash ─────────────────────────────────────────────────────
        // Hash of every field that matters for actionability and display.
        // Including bounds so a node that moved is detected as CHANGED.
        // Used by TreeCache.computeDiff to skip nodes that haven't changed.
        val contentHash = contentHashOf(
            text, contentDesc, className, roleDescription,
            visible, enabled, checked, focused, clickable, longClickable,
            focusable, selected, checkable, editable, scrollable, password,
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
            .setLongClickable(longClickable)
            .setFocusable(focusable)
            .setSelected(selected)
            .setCheckable(checkable)
            .setPassword(password)
            .setHint(hint)
            .setPackageName(packageName)
            .addAllActions(actions)
            .setRoleDescription(roleDescription)
            .setNodeKey(nodeKey)
            .setContentHash(contentHash)
            .build()

        results.add(proto)
        for (i in 0 until node.childCount) {
            node.getChild(i)?.let { results.addAll(flattenNode(it, "$path/$i")) }
        }
        return results
    }

    private fun actionName(action: AccessibilityNodeInfo.AccessibilityAction): String = when (action.id) {
        AccessibilityNodeInfo.ACTION_CLICK                     -> "click"
        AccessibilityNodeInfo.ACTION_LONG_CLICK                -> "longClick"
        AccessibilityNodeInfo.ACTION_FOCUS                     -> "focus"
        AccessibilityNodeInfo.ACTION_CLEAR_FOCUS               -> "clearFocus"
        AccessibilityNodeInfo.ACTION_SELECT                    -> "select"
        AccessibilityNodeInfo.ACTION_CLEAR_SELECTION           -> "clearSelection"
        AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS       -> "accessibilityFocus"
        AccessibilityNodeInfo.ACTION_CLEAR_ACCESSIBILITY_FOCUS -> "clearAccessibilityFocus"
        AccessibilityNodeInfo.ACTION_SCROLL_FORWARD            -> "scrollForward"
        AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD           -> "scrollBackward"
        AccessibilityNodeInfo.ACTION_COPY                      -> "copy"
        AccessibilityNodeInfo.ACTION_PASTE                     -> "paste"
        AccessibilityNodeInfo.ACTION_CUT                       -> "cut"
        AccessibilityNodeInfo.ACTION_SET_SELECTION             -> "setSelection"
        AccessibilityNodeInfo.ACTION_EXPAND                    -> "expand"
        AccessibilityNodeInfo.ACTION_COLLAPSE                  -> "collapse"
        AccessibilityNodeInfo.ACTION_DISMISS                   -> "dismiss"
        AccessibilityNodeInfo.ACTION_SET_TEXT                  -> "setText"
        else                                                   -> action.label?.toString() ?: "action_${action.id}"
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
