package com.moblight.daemon.bridge

import android.accessibilityservice.AccessibilityService
import android.app.UiAutomation
import android.graphics.Rect
import android.os.Bundle
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.view.accessibility.AccessibilityNodeInfo
import kotlin.math.max

class GestureExecutor(private val uiAuto: UiAutomation) {

    fun tap(x: Float, y: Float): Boolean {
        val downTime = SystemClock.uptimeMillis()
        if (!inject(MotionEvent.ACTION_DOWN, x, y, downTime, downTime)) {
            return clickNodeAt(x.toInt(), y.toInt())
        }
        Thread.sleep(50)
        inject(MotionEvent.ACTION_UP, x, y, downTime, SystemClock.uptimeMillis())
        return true
    }

    fun longPress(x: Float, y: Float): Boolean {
        val downTime = SystemClock.uptimeMillis()
        if (!inject(MotionEvent.ACTION_DOWN, x, y, downTime, downTime)) {
            // Fallback: ACTION_LONG_CLICK via accessibility
            val root = uiAuto.rootInActiveWindow ?: return false
            return findDeepestClickableAt(root, x.toInt(), y.toInt())
                ?.performAction(AccessibilityNodeInfo.ACTION_LONG_CLICK)
                ?: false
        }
        Thread.sleep(600)
        inject(MotionEvent.ACTION_UP, x, y, downTime, SystemClock.uptimeMillis())
        return true
    }

    fun goBack(): Boolean =
        uiAuto.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)

    /**
     * Dismisses the soft keyboard by clearing input focus from the currently
     * focused editable node. Does nothing if no editable has focus.
     */
    fun hideKeyboard(): Boolean {
        val root = uiAuto.rootInActiveWindow ?: return true
        val focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
            ?: return true  // no input focus → keyboard is already gone
        val cleared = focused.performAction(AccessibilityNodeInfo.ACTION_CLEAR_FOCUS)
        if (cleared) Thread.sleep(200)  // wait for dismiss animation
        return cleared
    }

    fun swipe(x1: Float, y1: Float, x2: Float, y2: Float, durationMs: Int): Boolean {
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
            Thread.sleep(sleepMs)
        }

        inject(MotionEvent.ACTION_UP, x2, y2, downTime, SystemClock.uptimeMillis())
        return true
    }

    fun type(text: String): Boolean {
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
        }
        val root = uiAuto.rootInActiveWindow ?: return false
        val focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
        if (focused != null) {
            return focused.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        }
        return findFirstEditable(root)
            ?.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
            ?: false
    }

    fun typeIntoNth(index: Int, text: String): Boolean {
        val root = uiAuto.rootInActiveWindow ?: return false
        val editables = mutableListOf<AccessibilityNodeInfo>()
        collectEditable(root, editables)
        val node = editables.getOrNull(index) ?: return false

        // Focus the field
        node.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        Thread.sleep(150)

        // Select all existing text then delete it, so onValueChange fires with ""
        // before we set the new value. This ensures Compose state is in sync.
        node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, Bundle().apply {
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, 0)
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, 9999)
        })
        node.performAction(AccessibilityNodeInfo.ACTION_CUT)
        Thread.sleep(50)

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

    private fun findFirstEditable(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        if (node.isEditable) return node
        for (i in 0 until node.childCount) {
            val found = findFirstEditable(node.getChild(i) ?: continue)
            if (found != null) return found
        }
        return null
    }

    private fun collectEditable(node: AccessibilityNodeInfo, result: MutableList<AccessibilityNodeInfo>) {
        if (node.isEditable) result.add(node)
        for (i in 0 until node.childCount) {
            node.getChild(i)?.let { collectEditable(it, result) }
        }
    }
}
