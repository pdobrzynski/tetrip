package com.moblight.daemon.bridge

import android.app.UiAutomation
import android.view.accessibility.AccessibilityEvent
import com.moblight.daemon.proto.UIEvent

object AccessibilityStream {

    fun attach(
        uiAuto: UiAutomation,
        onInvalidate: () -> Unit = {},
        emit: (UIEvent) -> Unit,
    ) {
        uiAuto.setOnAccessibilityEventListener { event ->
            // Invalidate the tree cache before emitting — ordering matters so
            // any getTree() triggered by the event sees a fresh walk.
            onInvalidate()
            try {
                val proto = UIEvent.newBuilder()
                    .setType(event.eventType.toProtoType())
                    .setSourceId(event.source?.viewIdResourceName ?: "")
                    .setText(event.text.joinToString())
                    .setTimestamp(System.currentTimeMillis())
                    .build()
                emit(proto)
            } catch (_: Exception) {
                // Flow channel closed — listener will be GC'd
            }
        }
    }

    private fun Int.toProtoType(): UIEvent.Type = when (this) {
        AccessibilityEvent.TYPE_VIEW_ACCESSIBILITY_FOCUSED -> UIEvent.Type.FOCUS_CHANGED
        AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED          -> UIEvent.Type.TEXT_CHANGED
        AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED     -> UIEvent.Type.NODE_APPEARED
        else                                               -> UIEvent.Type.NODE_APPEARED
    }
}
