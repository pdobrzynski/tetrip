package com.moblight.daemon.bridge

import android.accessibilityservice.AccessibilityService
import android.app.UiAutomation
import android.graphics.Rect
import android.os.Bundle
import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import kotlin.math.max
import kotlinx.coroutines.delay

class GestureExecutor(private val uiAuto: UiAutomation, private val bridge: UiAutomationBridge) {

    suspend fun tap(x: Float, y: Float): Boolean {
        val downTime = SystemClock.uptimeMillis()
        if (!inject(MotionEvent.ACTION_DOWN, x, y, downTime, downTime)) {
            return clickNodeAt(x.toInt(), y.toInt())
        }
        // 16ms matches one frame - enough for the touch dispatcher to process DOWN
        // before UP arrives, without the 50ms that was padding every tap.
        delay(16)
        inject(MotionEvent.ACTION_UP, x, y, downTime, SystemClock.uptimeMillis())
        return true
    }

    suspend fun longPress(x: Float, y: Float): Boolean {
        val downTime = SystemClock.uptimeMillis()
        if (!inject(MotionEvent.ACTION_DOWN, x, y, downTime, downTime)) {
            // Fallback: ACTION_LONG_CLICK via accessibility
            val root = uiAuto.rootInActiveWindow ?: return false
            return findDeepestClickableAt(root, x.toInt(), y.toInt())
                ?.performAction(AccessibilityNodeInfo.ACTION_LONG_CLICK)
                ?: false
        }
        delay(600)
        inject(MotionEvent.ACTION_UP, x, y, downTime, SystemClock.uptimeMillis())
        return true
    }

    fun goBack(): Boolean =
        uiAuto.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)

    /**
     * Injects a hardware key DOWN+UP pair by name. Returns false if the name is
     * not recognised. Volume and power keys require no app permission beyond the
     * INJECT_EVENTS grant that UiAutomation already holds.
     */
    fun pressKey(keyName: String): Boolean {
        val keyCode = KEY_NAME_TO_CODE[keyName] ?: return false
        val downTime = SystemClock.uptimeMillis()
        val down = KeyEvent(downTime, downTime, KeyEvent.ACTION_DOWN, keyCode, 0)
        val up   = KeyEvent(downTime, SystemClock.uptimeMillis(), KeyEvent.ACTION_UP, keyCode, 0)
        return uiAuto.injectInputEvent(down, true) && uiAuto.injectInputEvent(up, true)
    }

    /**
     * Clears the nth editable field via ACTION_SET_TEXT(""). Index matches
     * the same ordering used by typeIntoNth.
     */
    fun clearText(index: Int): Boolean {
        val node = editables().getOrNull(index) ?: return false
        return node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, "")
        })
    }

    /** True while an input-method window (the soft keyboard) is on screen. */
    fun isKeyboardShown(): Boolean =
        uiAuto.windows.any { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }

    /**
     * Dismisses the soft keyboard with Back - which the keyboard consumes, so it
     * never navigates - and waits for its window to go. Does nothing when no
     * keyboard is shown. Returns false if it is still up after the wait.
     */
    suspend fun hideKeyboard(): Boolean {
        if (!isKeyboardShown()) return true
        uiAuto.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
        repeat(20) {
            if (!isKeyboardShown()) return true
            delay(50)
        }
        return !isKeyboardShown()
    }

    suspend fun swipe(x1: Float, y1: Float, x2: Float, y2: Float, durationMs: Int): Boolean {
        val downTime = SystemClock.uptimeMillis()
        val steps    = max(durationMs / 16, 10)   // ~60 fps; at least 10 steps
        val sleepMs  = durationMs.toLong() / steps

        inject(MotionEvent.ACTION_DOWN, x1, y1, downTime, downTime)

        for (i in 1..steps) {
            val t = i.toFloat() / steps
            inject(
                MotionEvent.ACTION_MOVE,
                x1 + (x2 - x1) * t,
                y1 + (y2 - y1) * t,
                downTime,
                downTime + durationMs.toLong() * i / steps
            )
            delay(sleepMs)
        }

        inject(MotionEvent.ACTION_UP, x2, y2, downTime, SystemClock.uptimeMillis())
        return true
    }

    /**
     * Scrolls a container by one logical page using the accessibility scroll action.
     * Faster and more reliable than gesture-based swipes for programmatic scrolling:
     * no animation duration, no bounce physics, and returns false when the container
     * is already at the end of its scrollable range (use for stall detection).
     *
     * node_key supports exact resource_id match and suffix match (e.g. "list_items"
     * matches "com.example:id/list_items").
     */
    fun scroll(nodeKey: String, forward: Boolean): Boolean {
        val roots = bridge.windowRoots().map { it.root }
        // Key lookup first; fall back to the first scrollable node in the tree so that
        // class-path keys (no viewIdResourceName) don't silently return false.
        val node = roots.firstNotNullOfOrNull { findScrollableByKey(it, nodeKey) }
            ?: roots.firstNotNullOfOrNull { findFirstScrollable(it) }
            ?: return false
        val action = if (forward) AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
                     else        AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
        return node.performAction(action)
    }

    private fun findScrollableByKey(root: AccessibilityNodeInfo, key: String): AccessibilityNodeInfo? {
        // Fast path: resource ID lookup (handles fully qualified IDs).
        root.findAccessibilityNodeInfosByViewId(key)
            .firstOrNull { it.isScrollable }
            ?.let { return it }

        // Suffix walk: matches short keys like "list_items" → "com.example:id/list_items".
        return walkForScrollable(root, key)
    }

    private fun walkForScrollable(node: AccessibilityNodeInfo, key: String): AccessibilityNodeInfo? {
        val id = node.viewIdResourceName
        if (node.isScrollable && id != null && (id == key || id.endsWith("/$key"))) return node
        for (i in 0 until node.childCount) {
            val found = walkForScrollable(node.getChild(i) ?: continue, key)
            if (found != null) return found
        }
        return null
    }

    private fun findFirstScrollable(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        if (node.isScrollable) return node
        for (i in 0 until node.childCount) {
            val found = findFirstScrollable(node.getChild(i) ?: continue)
            if (found != null) return found
        }
        return null
    }

    fun type(text: String): Boolean {
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
        }
        val focused = uiAuto.rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
        if (focused != null) {
            return focused.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        }
        return editables().firstOrNull()
            ?.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
            ?: false
    }

    suspend fun typeIntoNth(index: Int, text: String): Boolean {
        val node = editables().getOrNull(index) ?: return false

        // ACTION_SET_TEXT injects text directly without input focus - no keyboard needed.
        // ACTION_CLICK was removed: clicking an EditText triggers the soft keyboard animation
        // (~800ms per field), which adds no value since ACTION_SET_TEXT works without focus.

        // Clear existing text by setting it to "" so onValueChange("") fires in Compose,
        // keeping its internal state in sync before we set the real value.
        // ACTION_CUT was used here before but triggered Android's clipboard tooltip - avoid it.
        node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, "")
        })
        delay(50)

        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
        }
        return node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
    }

    // ── Internals ────────────────────────────────────────────────────────────────

    /**
     * Injects a single MotionEvent. Blocks until processed for DOWN and UP;
     * fire-and-forget for MOVE (keeps the loop tight).
     */
    private fun inject(action: Int, x: Float, y: Float, downTime: Long, eventTime: Long): Boolean {
        val ev = MotionEvent.obtain(downTime, eventTime, action, x, y, 0).apply {
            source = InputDevice.SOURCE_TOUCHSCREEN
        }
        val sync   = action != MotionEvent.ACTION_MOVE
        val result = uiAuto.injectInputEvent(ev, sync)
        ev.recycle()
        return result
    }

    private fun clickNodeAt(x: Int, y: Int): Boolean {
        val root = uiAuto.rootInActiveWindow ?: return false
        return findDeepestClickableAt(root, x, y)
            ?.performAction(AccessibilityNodeInfo.ACTION_CLICK)
            ?: false
    }

    private fun findDeepestClickableAt(node: AccessibilityNodeInfo, x: Int, y: Int): AccessibilityNodeInfo? {
        val bounds = Rect()
        node.getBoundsInScreen(bounds)
        if (!bounds.contains(x, y)) return null
        for (i in node.childCount - 1 downTo 0) {
            val child = node.getChild(i) ?: continue
            val found = findDeepestClickableAt(child, x, y)
            if (found != null) return found
        }
        return if (node.isClickable) node else null
    }

    /**
     * Editable fields across the tree's windows, in the same order as the tree
     * (UiAutomationBridge.getTree), so an index computed from it matches here.
     */
    private fun editables(): List<AccessibilityNodeInfo> =
        mutableListOf<AccessibilityNodeInfo>().also { result ->
            bridge.windowRoots().forEach { collectEditable(it.root, result) }
        }

    private fun collectEditable(node: AccessibilityNodeInfo, result: MutableList<AccessibilityNodeInfo>) {
        if (node.isEditable) result.add(node)
        for (i in 0 until node.childCount) {
            node.getChild(i)?.let { collectEditable(it, result) }
        }
    }

    companion object {
        private val KEY_NAME_TO_CODE = mapOf(
            "back"         to KeyEvent.KEYCODE_BACK,
            "home"         to KeyEvent.KEYCODE_HOME,
            "enter"        to KeyEvent.KEYCODE_ENTER,
            "delete"       to KeyEvent.KEYCODE_DEL,
            "tab"          to KeyEvent.KEYCODE_TAB,
            "space"        to KeyEvent.KEYCODE_SPACE,
            "escape"       to KeyEvent.KEYCODE_ESCAPE,
            "menu"         to KeyEvent.KEYCODE_MENU,
            "volume_up"    to KeyEvent.KEYCODE_VOLUME_UP,
            "volume_down"  to KeyEvent.KEYCODE_VOLUME_DOWN,
            "power"        to KeyEvent.KEYCODE_POWER,
            "dpad_up"      to KeyEvent.KEYCODE_DPAD_UP,
            "dpad_down"    to KeyEvent.KEYCODE_DPAD_DOWN,
            "dpad_left"    to KeyEvent.KEYCODE_DPAD_LEFT,
            "dpad_right"   to KeyEvent.KEYCODE_DPAD_RIGHT,
            "dpad_center"  to KeyEvent.KEYCODE_DPAD_CENTER,
        )
    }
}
