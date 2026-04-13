package com.moblight.daemon.bridge

import android.app.UiAutomation
import com.moblight.daemon.proto.NodeDiff
import com.moblight.daemon.proto.UIEvent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

object AccessibilityStream {

    // Idle threshold: if no new accessibility event arrives within this window,
    // the UI is considered settled and a FRAME_STABLE event is emitted.
    private const val IDLE_MS = 20L

    // Maximum time to wait for idle before flushing anyway (caps animation storms).
    private const val MAX_COALESCE_MS = 150L

    fun attach(
        uiAuto: UiAutomation,
        onInvalidate: () -> List<NodeDiff>,
        emit: (UIEvent) -> Unit,
    ) {
        val scope = CoroutineScope(Dispatchers.Default + SupervisorJob())
        var debounceJob: Job? = null
        var lastEventTime = 0L

        uiAuto.setOnAccessibilityEventListener { event ->
            if (event.source == null) return@setOnAccessibilityEventListener

            lastEventTime = System.currentTimeMillis()

            // All events coalesce: cancel any pending flush and restart the idle
            // timer. The flush fires once the UI goes quiet for IDLE_MS, or
            // unconditionally after MAX_COALESCE_MS to bound animation storms.
            debounceJob?.cancel()
            val capturedLastEventTime = lastEventTime
            debounceJob = scope.launch {
                val deadline = capturedLastEventTime + MAX_COALESCE_MS
                while (true) {
                    delay(IDLE_MS)
                    val idle = System.currentTimeMillis() - lastEventTime >= IDLE_MS
                    val overdue = System.currentTimeMillis() >= deadline
                    if (idle || overdue) break
                }
                val diffs = onInvalidate()
                dispatchEvent(diffs, emit)
            }
        }
    }

    private fun dispatchEvent(
        diffs: List<NodeDiff>,
        emit: (UIEvent) -> Unit,
    ) {
        try {
            val type = typeFromDiffs(diffs)
            val proto = UIEvent.newBuilder()
                .setType(type)
                .setTimestamp(System.currentTimeMillis())
                .addAllDiffs(diffs)
                .build()
            emit(proto)
        } catch (_: Exception) {
            // Flow channel closed — listener will be GC'd
        }
    }

    /**
     * Derives a semantic event type from the diff set rather than from the raw
     * Android event type (which is unreliable — TYPE_WINDOW_CONTENT_CHANGED fires
     * for animations, focus shifts, and actual content changes alike).
     *
     * Priority: REMOVED > APPEARED > TEXT/FOCUS changes > FRAME_STABLE (no diffs).
     */
    private fun typeFromDiffs(diffs: List<NodeDiff>): UIEvent.Type {
        if (diffs.isEmpty()) return UIEvent.Type.FRAME_STABLE
        val kinds = diffs.map { it.kind }.toSet()
        return when {
            NodeDiff.Kind.REMOVED in kinds -> UIEvent.Type.NODE_DISAPPEARED
            NodeDiff.Kind.ADDED   in kinds -> UIEvent.Type.NODE_APPEARED
            else -> {
                // CHANGED only — inspect what changed
                val anyTextChange = diffs.any { it.node.text.isNotEmpty() }
                if (anyTextChange) UIEvent.Type.TEXT_CHANGED else UIEvent.Type.NODE_APPEARED
            }
        }
    }
}
