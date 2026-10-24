package com.moblight.daemon.bridge

import android.app.UiAutomation
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import com.moblight.daemon.proto.AccessibilityNode
import com.moblight.daemon.proto.AccessibilityTree
import com.moblight.daemon.proto.Rect

/** A window whose nodes go into the tree. */
class WindowRoot(
    val root: AccessibilityNodeInfo,
    val windowId: Int,
    val windowType: String,
    /** Path prefix for this window's node keys - unique across windows. */
    val path: String,
    /** Screen areas of the windows stacked above this one. */
    val coveredBy: List<android.graphics.Rect>,
)

class UiAutomationBridge(private val uiAuto: UiAutomation) {

    fun getTree(): AccessibilityTree = AccessibilityTree.newBuilder()
        .addAllNodes(windowRoots().flatMap { flattenNode(it.root, it.path, it) })
        .build()

    /**
     * The windows whose nodes form the tree, topmost first, so a query finds a
     * dialog's node before one with the same text behind it:
     *  - every application window (the app, its dialogs and popups, and other
     *    apps' dialogs such as the permission controller);
     *  - whichever window is active or focused (e.g. the notification shade).
     * The soft keyboard and the system bars are left out unless active - their
     * keys and buttons ("Done", "Back") would collide with the app's own nodes -
     * but they still cover what lies beneath them.
     *
     * Falls back to the active window alone when the system reports no windows.
     */
    fun windowRoots(): List<WindowRoot> {
        val windows = uiAuto.windows.sortedByDescending { it.layer }
        if (windows.isEmpty()) {
            val root = uiAuto.rootInActiveWindow ?: return emptyList()
            return listOf(WindowRoot(root, -1, "application", "0", emptyList()))
        }
        // The active window is read through rootInActiveWindow: nodes reached via
        // AccessibilityWindowInfo.getRoot() were seen to report stale text after edits.
        val activeRoot = uiAuto.rootInActiveWindow
        val above = mutableListOf<android.graphics.Rect>()
        val roots = mutableListOf<WindowRoot>()
        for (window in windows) {
            val included = window.type != AccessibilityWindowInfo.TYPE_INPUT_METHOD &&
                (window.type == AccessibilityWindowInfo.TYPE_APPLICATION || window.isActive || window.isFocused)
            if (included) {
                val root = activeRoot?.takeIf { it.windowId == window.id } ?: window.root
                root?.let { roots += WindowRoot(it, window.id, typeName(window.type), "w${window.id}", above.toList()) }
            }
            above += android.graphics.Rect().also(window::getBoundsInScreen)
        }
        return roots
    }

    /**
     * Whether the window holding [nodeKey] takes input: it has focus, or the
     * focused window is its own app's (a non-focusable popup). Another app's
     * window - a permission dialog animating in over the app, an app launching
     * over the launcher - shows its nodes before it gets focus and drops input
     * until then. True when the key names no known window.
     */
    fun acceptsInput(nodeKey: String): Boolean {
        val id = WINDOW_KEY.find(nodeKey)?.groupValues?.get(1)?.toIntOrNull() ?: return true
        val windows = uiAuto.windows
        val window = windows.firstOrNull { it.id == id } ?: return true
        if (window.isFocused) return true
        val focused = windows.firstOrNull { it.isFocused } ?: return false
        return focused.root?.packageName == window.root?.packageName
    }

    /** The live node behind [nodeKey], followed down its tree path (see flattenNode). */
    fun nodeAt(nodeKey: String): AccessibilityNodeInfo? {
        val path = nodeKey.substringAfterLast(':').split('/')
        var node = windowRoots().firstOrNull { it.path == path[0] }?.root ?: return null
        for (index in path.drop(1)) node = node.getChild(index.toIntOrNull() ?: return null) ?: return null
        return node
    }

    private fun typeName(type: Int): String = when (type) {
        AccessibilityWindowInfo.TYPE_APPLICATION           -> "application"
        AccessibilityWindowInfo.TYPE_SYSTEM                -> "system"
        AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY -> "accessibility_overlay"
        AccessibilityWindowInfo.TYPE_SPLIT_SCREEN_DIVIDER  -> "split_screen_divider"
        else                                               -> "type_$type"
    }

    /**
     * DFS traversal that flattens the hierarchy into a list.
     *
     * @param path  position string like "w12", "w12/2", "w12/2/1" - stable across
     *              events as long as the tree structure doesn't change.
     *              Used as the fallback identity key for anonymous nodes.
     */
    private fun flattenNode(node: AccessibilityNodeInfo, path: String, window: WindowRoot): List<AccessibilityNode> {
        val results = mutableListOf<AccessibilityNode>()
        val bounds = android.graphics.Rect()
        node.getBoundsInScreen(bounds)

        val resourceId    = node.viewIdResourceName ?: ""
        val className     = node.className?.toString() ?: ""
        // An empty field reports its hint as text; the hint is in `hint`.
        val text          = if (node.isShowingHintText) "" else node.text?.toString() ?: ""
        val contentDesc   = node.contentDescription?.toString() ?: ""
        val hint          = node.hintText?.toString() ?: ""
        val packageName   = node.packageName?.toString() ?: ""
        // Visible to the user and not under a window stacked above this one
        // (a dialog, the keyboard, a system bar) - a tap there would land on that window.
        val visible       = node.isVisibleToUser &&
            window.coveredBy.none { it.contains(bounds.centerX(), bounds.centerY()) }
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
            .setWindowId(window.windowId)
            .setWindowType(window.windowType)
            .setNodeKey(nodeKey)
            .setContentHash(contentHash)
            .build()

        results.add(proto)
        for (i in 0 until node.childCount) {
            node.getChild(i)?.let { results.addAll(flattenNode(it, "$path/$i", window)) }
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

/** The window id in a node key: `…:w128/0/1` or `w128/0/1`. */
private val WINDOW_KEY = Regex("""(?:^|:)w(\d+)(?:/|$)""")
