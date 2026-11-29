package com.tetrip.daemon.bridge

import android.accessibilityservice.AccessibilityService
import android.app.UiAutomation
import android.graphics.Rect
import android.os.Bundle
import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import com.tetrip.daemon.proto.AccessibilityNode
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
        return inject(MotionEvent.ACTION_UP, x, y, downTime, SystemClock.uptimeMillis())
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
        return inject(MotionEvent.ACTION_UP, x, y, downTime, SystemClock.uptimeMillis())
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

        if (!inject(MotionEvent.ACTION_DOWN, x1, y1, downTime, downTime)) return false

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

        return inject(MotionEvent.ACTION_UP, x2, y2, downTime, SystemClock.uptimeMillis())
    }

    /** A finger on the screen, from [touchDown] until [liftStill]. */
    class Touch internal constructor(val downTime: Long, var x: Float, var y: Float, var movedAt: Long)

    /** Puts a finger down at (x, y); null when the touch could not be injected. */
    fun touchDown(x: Float, y: Float): Touch? {
        val now = SystemClock.uptimeMillis()
        if (!inject(MotionEvent.ACTION_DOWN, x, y, now, now)) return null
        return Touch(now, x, y, now)
    }

    /** Moves [touch] to (x, y), without waiting for the app to handle it. */
    fun touchMove(touch: Touch, x: Float, y: Float) {
        val now = SystemClock.uptimeMillis()
        inject(MotionEvent.ACTION_MOVE, x, y, touch.downTime, now)
        touch.x = x
        touch.y = y
        touch.movedAt = now
    }

    /**
     * Lifts [touch] so the content stays where it is: no fling. Velocity
     * trackers (the platform's and Compose's) treat a finger that has not moved
     * for 40ms as stopped and drop what came before; the finger holds still that
     * long, reports the same position once more, then lifts at zero speed. A list
     * that snaps still animates to its snap position.
     */
    suspend fun liftStill(touch: Touch): Boolean {
        val held = SystemClock.uptimeMillis() - touch.movedAt
        if (held < LIFT_STILL_MS) delay(LIFT_STILL_MS - held)
        val now = SystemClock.uptimeMillis()
        inject(MotionEvent.ACTION_MOVE, touch.x, touch.y, touch.downTime, now, sync = true)
        return inject(MotionEvent.ACTION_UP, touch.x, touch.y, touch.downTime, SystemClock.uptimeMillis())
    }

    /**
     * Scrolls [container] (a node of the flattened tree) one page with
     * ACTION_SCROLL_FORWARD/BACKWARD. Returns false when it is already at
     * that end of its range, or no longer on screen. Acts on that node itself:
     * a pager and the list it wraps share their bounds.
     */
    fun scroll(container: AccessibilityNode, forward: Boolean): Boolean {
        val node = bridge.nodeAt(container.nodeKey)?.takeIf { it.isScrollable } ?: return false
        val action = if (forward) AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
                     else        AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
        return node.performAction(action)
    }

    /**
     * Scrolls just far enough to show the node behind [nodeKey] whole
     * (ACTION_SHOW_ON_SCREEN - the view asks its scrolling parents for its
     * rectangle). Returns false when the node is gone or nothing handles it.
     */
    fun showOnScreen(nodeKey: String): Boolean =
        bridge.nodeAt(nodeKey)
            ?.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SHOW_ON_SCREEN.id)
            ?: false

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

    /** Adds [text] after the nth editable field's text, in one ACTION_SET_TEXT. */
    fun appendIntoNth(index: Int, text: String): Boolean {
        val node = editables().getOrNull(index) ?: return false
        return setText(node, currentText(node) + text)
    }

    /**
     * Types [text] into the nth editable field with key events, one character
     * every [keyDelayMs] - as a hardware keyboard would, so the app sees every
     * change (debounce, search-as-you-type). The field is cleared unless
     * [append], then gets input focus with the cursor at the end. A character
     * the virtual key map cannot produce (emoji, most non-Latin scripts) is
     * added with ACTION_SET_TEXT instead.
     */
    suspend fun typeKeysIntoNth(index: Int, text: String, append: Boolean, keyDelayMs: Long): Boolean {
        val node = editables().getOrNull(index) ?: return false
        if (!append && !setText(node, "")) return false
        node.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
        val end = currentText(node).length
        node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, Bundle().apply {
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, end)
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, end)
        })
        val keys = KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD)
        for ((i, char) in text.withIndex()) {
            if (i > 0) delay(keyDelayMs)
            val events = keys.getEvents(charArrayOf(char))
            val typed = if (events != null) {
                events.all { uiAuto.injectInputEvent(it, true) }
            } else {
                node.refresh()
                setText(node, currentText(node) + char)
            }
            if (!typed) return false
        }
        return true
    }

    private fun setText(node: AccessibilityNodeInfo, text: String): Boolean =
        node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
        })

    /** The field's text - empty while it shows its hint. */
    private fun currentText(node: AccessibilityNodeInfo): String =
        if (node.isShowingHintText) "" else node.text?.toString() ?: ""

    // ── Internals ────────────────────────────────────────────────────────────────

    /**
     * Injects a single MotionEvent. Blocks until processed for DOWN and UP;
     * fire-and-forget for MOVE (keeps the loop tight).
     */
    private fun inject(
        action: Int, x: Float, y: Float, downTime: Long, eventTime: Long,
        sync: Boolean = action != MotionEvent.ACTION_MOVE,
    ): Boolean {
        val ev = MotionEvent.obtain(downTime, eventTime, action, x, y, 0).apply {
            source = InputDevice.SOURCE_TOUCHSCREEN
        }
        val result = uiAuto.injectInputEvent(ev, sync)
        ev.recycle()
        return result
    }

    /**
     * ACTION_CLICK on [target] itself - not on whatever is at its position, so a
     * window that is still animating in or re-laying out cannot move another node
     * under it.
     */
    fun click(target: AccessibilityNode): Boolean {
        val node = bridge.nodeAt(target.nodeKey) ?: return false
        if ((node.viewIdResourceName ?: "") != target.resourceId) return false
        return node.performAction(AccessibilityNodeInfo.ACTION_CLICK)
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
        /**
         * How long a finger holds still before [liftStill] lifts it: past the 40ms
         * after which Android's VelocityTracker (ASSUME_POINTER_STOPPED_TIME) and
         * Compose's (AssumePointerMoveStoppedMilliseconds) count it as stopped.
         */
        private const val LIFT_STILL_MS = 50L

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
