package com.moblight.daemon.bridge

import android.app.UiAutomation
import android.view.accessibility.AccessibilityEvent
import com.moblight.daemon.proto.NodeDiff
import com.moblight.daemon.proto.UIEvent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

object AccessibilityStream {

    fun attach(
        uiAuto: UiAutomation,
        onInvalidate: () -> List<NodeDiff>,
        emit: (UIEvent) -> Unit,
    ) {
        val scope = CoroutineScope(Dispatchers.Default + SupervisorJob())
        var debounceJob: Job? = null

        uiAuto.setOnAccessibilityEventListener { event ->
            if (event.eventType == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) {
                // High-frequency during animations — coalesce into one event per frame.
                // The diff is computed from the latest tree state when the debounce fires,
                // so intermediate frames are skipped but no information is lost.
                debounceJob?.cancel()
                debounceJob = scope.launch {
                    delay(16) // ~1 frame at 60fps
                    val diffs = onInvalidate()
                    dispatchEvent(event, diffs, emit)
                }
            } else {
                // State-change events (text, focus, visibility) — emit immediately.
                debounceJob?.cancel()
                debounceJob = null
                val diffs = onInvalidate()
                dispatchEvent(event, diffs, emit)
            }
        }
    }

    private fun dispatchEvent(
        event: AccessibilityEvent,
        diffs: List<NodeDiff>,
        emit: (UIEvent) -> Unit,
    ) {
        try {
            val proto = UIEvent.newBuilder()
                .setType(event.eventType.toProtoType())
                .setSourceId(event.source?.viewIdResourceName ?: "")
                .setText(event.text.joinToString())
                .setTimestamp(System.currentTimeMillis())
                .addAllDiffs(diffs)
                .build()
            emit(proto)
        } catch (_: Exception) {
            // Flow channel closed — listener will be GC'd
        }
    }

    private fun Int.toProtoType(): UIEvent.Type = when (this) {
        AccessibilityEvent.TYPE_VIEW_ACCESSIBILITY_FOCUSED -> UIEvent.Type.FOCUS_CHANGED
        AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED          -> UIEvent.Type.TEXT_CHANGED
        AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED     -> UIEvent.Type.NODE_APPEARED
        else                                               -> UIEvent.Type.NODE_APPEARED
    }
}
