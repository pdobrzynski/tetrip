package com.tetrip.daemon.bridge

import android.app.UiAutomation
import android.content.Context
import android.graphics.Point
import android.hardware.display.DisplayManager
import android.os.Build
import android.os.SystemClock
import android.util.Log
import android.view.Display
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import com.tetrip.daemon.proto.AccessibilityNode
import com.tetrip.daemon.proto.AccessibilityTree
import com.tetrip.daemon.proto.Rect
import java.lang.reflect.Method

/** A window whose nodes go into the tree. */
class WindowRoot(
    val root: AccessibilityNodeInfo,
    val windowId: Int,
    val windowType: String,
    /** Path prefix for this window's node keys - unique across windows. */
    val path: String,
    /** Screen areas of the windows stacked above this one. */
    val coveredBy: List<android.graphics.Rect>,
    /** The display's area: a node centred outside it is off screen. */
    val display: android.graphics.Rect,
)

/**
 * @param onWindowMoved called when a walk finds a window somewhere other than
 *        where the previous walk saw it (see [windowRoots]), and when a window
 *        transition just ended (see [awaitWindowTransitions]).
 */
class UiAutomationBridge(
    private val uiAuto: UiAutomation,
    context: Context,
    private val onWindowMoved: () -> Unit,
) {

    private val displays = context.getSystemService(DisplayManager::class.java)

    /** Where each window in the tree was on the last walk, by window id. */
    private val lastWindowBounds = mutableMapOf<Int, android.graphics.Rect>()

    /** Each window's nodes from the last walk, by window id. */
    private val lastWindowNodes = mutableMapOf<Int, List<AccessibilityNode>>()

    /**
     * A window that is still listed but whose root can't be read keeps its nodes
     * from the previous walk: while windows animate in or out, getRoot() returns
     * null for a walk or two, and dropping the window would report all its nodes
     * as removed and then added again.
     */
    fun getTree(): AccessibilityTree {
        val listed = listedWindows()
        val walked = listed.associate { w -> w.id to w.root?.let { flattenNode(it.root, it.path, it) } }
        val nodes = synchronized(lastWindowNodes) {
            val current = walked.mapValues { (id, nodes) -> nodes ?: lastWindowNodes[id].orEmpty() }
            lastWindowNodes.clear()
            lastWindowNodes.putAll(current)
            listed.flatMap { current.getValue(it.id) }
        }
        return AccessibilityTree.newBuilder().addAllNodes(nodes).build()
    }

    /**
     * Whether [node], read from a walk, is no longer where that walk saw it -
     * and if so, drops the node cache so the next walk reads every node afresh.
     * The UiAutomation node cache is kept fresh by accessibility events, but a
     * window animating in (Samsung scales an activity in as it starts) moves its
     * nodes without one: a walk of the cache shows a target where it was
     * mid-animation, and a tap there lands on its neighbour. False before
     * Android 14, which has no way to drop the cache.
     */
    fun movedSinceWalk(node: AccessibilityNode): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return false
        val live = nodeAt(node.nodeKey)?.let(::AccessibilityNodeInfo) ?: return false
        if (!live.refresh()) return false
        val r = android.graphics.Rect().also(live::getBoundsInScreen)
        val b = node.bounds
        if (r.left == b.left && r.top == b.top && r.right == b.right && r.bottom == b.bottom) return false
        uiAuto.clearCache()
        return true
    }

    /**
     * Drops the UiAutomation node cache, so the next walk reads every node from
     * the app rather than as the last accessibility event left it - an app may
     * report a scroll a batch later (Compose: every 100ms). False before Android
     * 14, which has no way to drop it.
     */
    fun dropNodeCache(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return false
        uiAuto.clearCache()
        return true
    }

    /**
     * Blocks until the system has no window transition running: an activity or
     * app opening, closing or switching. Accessibility cannot see these coming -
     * a launching window can sit where it appeared for a moment, then slide in,
     * with no event in between - and a touch sent meanwhile is held, then lands
     * where the window has moved away from. Returns at once when nothing moves.
     *
     * Uses UiAutomation.syncInputTransactions(true), a test API (Android 12+)
     * reachable because the daemon runs with `--no-hidden-api-checks`. Where it
     * is missing, or fails, this does nothing and the accessibility-based
     * stability checks alone decide.
     */
    fun awaitWindowTransitions() {
        val sync = syncInputTransactions ?: return
        try {
            val started = SystemClock.uptimeMillis()
            sync.invoke(uiAuto, true)
            // Nodes moved with their window and no accessibility event, and their
            // positions in accessibility catch up a moment later: read them afresh,
            // and let the target hold still before acting on it.
            if (SystemClock.uptimeMillis() - started >= TRANSITION_WAIT_MS) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) uiAuto.clearCache()
                onWindowMoved()
            }
        } catch (e: Exception) {
            Log.w("tetrip", "syncInputTransactions failed - not waiting for window transitions", e)
            syncInputTransactions = null
        }
    }

    @Volatile private var syncInputTransactions: Method? =
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) null
        else try {
            UiAutomation::class.java.getMethod("syncInputTransactions", Boolean::class.javaPrimitiveType)
        } catch (e: Exception) {
            Log.w("tetrip", "syncInputTransactions is not available - not waiting for window transitions", e)
            null
        }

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
     *
     * A window that moved since the previous walk is reported to [onWindowMoved]:
     * a window sliding or scaling in (a new activity, a side sheet) moves every
     * node in it without an accessibility event.
     */
    fun windowRoots(): List<WindowRoot> = listedWindows().mapNotNull { it.root }

    /** A window [windowRoots] includes; [root] is null when it could not be read. */
    private class ListedWindow(val id: Int, val root: WindowRoot?)

    private fun listedWindows(): List<ListedWindow> {
        val display = displayBounds()
        val windows = uiAuto.windows.sortedByDescending { it.layer }
        if (windows.isEmpty()) {
            val root = uiAuto.rootInActiveWindow ?: return emptyList()
            return listOf(ListedWindow(-1, WindowRoot(root, -1, "application", "0", emptyList(), display)))
        }
        // The active window is read through rootInActiveWindow: nodes reached via
        // AccessibilityWindowInfo.getRoot() were seen to report stale text after edits.
        val activeRoot = uiAuto.rootInActiveWindow
        val above = mutableListOf<android.graphics.Rect>()
        val listed = mutableListOf<ListedWindow>()
        val placed = mutableMapOf<Int, android.graphics.Rect>()
        for (window in windows) {
            val bounds = android.graphics.Rect().also(window::getBoundsInScreen)
            val included = window.type != AccessibilityWindowInfo.TYPE_INPUT_METHOD &&
                (window.type == AccessibilityWindowInfo.TYPE_APPLICATION || window.isActive || window.isFocused)
            if (included) {
                val root = (activeRoot?.takeIf { it.windowId == window.id } ?: window.root)?.let {
                    WindowRoot(it, window.id, typeName(window.type), "w${window.id}", above.toList(), display)
                }
                listed += ListedWindow(window.id, root)
                if (root != null) placed[window.id] = bounds
            }
            above += bounds
        }
        val moved = synchronized(lastWindowBounds) {
            val any = placed.any { (id, bounds) -> lastWindowBounds[id].let { it != null && it != bounds } }
            lastWindowBounds.clear()
            lastWindowBounds.putAll(placed)
            any
        }
        if (moved) onWindowMoved()
        return listed
    }

    /** The default display in its current rotation; unbounded if it cannot be read. */
    private fun displayBounds(): android.graphics.Rect {
        val display = displays.getDisplay(Display.DEFAULT_DISPLAY)
            ?: return android.graphics.Rect(Int.MIN_VALUE, Int.MIN_VALUE, Int.MAX_VALUE, Int.MAX_VALUE)
        val size = Point()
        @Suppress("DEPRECATION")
        display.getRealSize(size)
        return android.graphics.Rect(0, 0, size.x, size.y)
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

    /**
     * The live node behind [nodeKey], followed down its tree path (see flattenNode).
     * Null when the path no longer leads anywhere - the UI changed since the walk
     * that made the key (getChild throws for an index past the end).
     */
    fun nodeAt(nodeKey: String): AccessibilityNodeInfo? {
        val path = nodeKey.substringAfterLast(':').split('/')
        var node = windowRoots().firstOrNull { it.path == path[0] }?.root ?: return null
        for (step in path.drop(1)) {
            val index = step.toIntOrNull()?.takeIf { it in 0 until node.childCount } ?: return null
            node = node.getChild(index) ?: return null
        }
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
        // Visible to the user, centred on the display, and not under a window stacked
        // above this one (a dialog, the keyboard, a system bar) - a tap there would land
        // on that window. isVisibleToUser only looks inside the node's own window, so a
        // window still sliding in from off screen reports its nodes as visible.
        val visible       = node.isVisibleToUser &&
            window.display.contains(bounds.centerX(), bounds.centerY()) &&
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
        val screenReaderFocusable = node.isScreenReaderFocusable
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
            focusable, selected, checkable, editable, scrollable, password, screenReaderFocusable,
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
            .setScreenReaderFocusable(screenReaderFocusable)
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
        android.R.id.accessibilityActionScrollUp               -> "scrollUp"
        android.R.id.accessibilityActionScrollDown             -> "scrollDown"
        android.R.id.accessibilityActionScrollLeft             -> "scrollLeft"
        android.R.id.accessibilityActionScrollRight            -> "scrollRight"
        android.R.id.accessibilityActionPageUp                 -> "pageUp"
        android.R.id.accessibilityActionPageDown               -> "pageDown"
        android.R.id.accessibilityActionPageLeft               -> "pageLeft"
        android.R.id.accessibilityActionPageRight              -> "pageRight"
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

/** A window transition wait at least this long moved nodes the node cache may still hold where they were. */
private const val TRANSITION_WAIT_MS = 20L

/** The window id in a node key: `…:w128/0/1` or `w128/0/1`. */
private val WINDOW_KEY = Regex("""(?:^|:)w(\d+)(?:/|$)""")
