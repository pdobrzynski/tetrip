package com.tetrip.daemon.bridge

import android.app.UiAutomation
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import com.tetrip.daemon.diag.Diagnostics
import com.tetrip.daemon.proto.NodeDiff
import com.tetrip.daemon.proto.UIEvent
import java.io.Closeable
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

object AccessibilityStream {

    // Idle threshold: if no new accessibility event arrives within this window,
    // the UI is considered settled and a FRAME_STABLE event is emitted.
    private const val IDLE_MS = 10L

    // Maximum time to wait for idle before flushing anyway (caps animation storms).
    private const val MAX_COALESCE_MS = 20L

    // Watchdog cadence: catches tree changes that don't fire an AccessibilityEvent
    // (e.g. Compose contentDescription driven by Modifier.semantics).
    private const val POLL_INTERVAL_MS = 200L

    // Skip a poll iteration if a real event fired within this window - keeps
    // the watchdog from racing the event-driven debouncer for the same change.
    private const val POLL_QUIESCE_MS = 200L

    // Resource-id patterns that identify a "screen" node (same heuristic as the TS client).
    private val SCREEN_ID = Regex("screen|fragment|page|activity|route", RegexOption.IGNORE_CASE)

    // While above 0, the stream reads no tree for content changes (see holdWhile).
    private val holds = AtomicInteger(0)

    /**
     * Runs [block] with the stream's tree reads for content changes held back,
     * then lets them catch up with one read. For a gesture the daemon makes
     * itself (a drag scroll): while content moves, a View app reports every
     * frame, and each read is a series of calls on the app's main thread - the
     * thread that has to handle the gesture's touches. Window transitions are
     * still streamed at once.
     */
    suspend fun <T> holdWhile(block: suspend () -> T): T {
        holds.incrementAndGet()
        try {
            return block()
        } finally {
            holds.decrementAndGet()
        }
    }

    // Single-listener guard. UiAutomation only supports one listener at a time, so
    // a second concurrent attach() would clobber the first. Reject the second caller.
    private val attached = AtomicBoolean(false)

    class AlreadyAttachedException : IllegalStateException(
        "AccessibilityStream already attached - only one streamEvents client is supported at a time"
    )

    // The attached client stream's event handler, fed by the listener [install]
    // registers. UiAutomation supports a single listener, so it is shared.
    @Volatile private var sink: ((AccessibilityEvent) -> Unit)? = null

    /**
     * Registers the daemon's one accessibility-event listener, for its whole
     * lifetime. [onEvent] runs for every event - also while no client holds the
     * event stream, so daemon-side waits (idle, wait conditions) always see UI
     * activity. Events also reach the attached stream, if any.
     */
    fun install(uiAuto: UiAutomation, onEvent: () -> Unit) {
        uiAuto.setOnAccessibilityEventListener { event ->
            onEvent()
            sink?.invoke(event)
        }
    }

    /** An attached stream. [close] detaches it. */
    interface Handle : Closeable {
        /**
         * Diffs the live tree now and streams any change, in order with the
         * event-driven and watchdog dispatches. Returns the stream version
         * that reflects the UI at the time of the call.
         */
        fun flush(): Int
    }

    /**
     * Starts coalescing accessibility events (from the listener [install]
     * registered) into UIEvent emissions. Returns a [Handle] whose close() cancels
     * the coroutine scope and stops the forwarding - caller must invoke it when the
     * stream ends, otherwise orphaned scopes keep firing into closed flows.
     *
     * Throws [AlreadyAttachedException] if another caller is already attached.
     */
    fun attach(
        uiAuto: UiAutomation,
        onInvalidate: () -> TreeDelta,
        onPoll: () -> TreeDelta,
        emit: (UIEvent) -> Unit,
    ): Handle {
        if (!attached.compareAndSet(false, true)) throw AlreadyAttachedException()
        val scope = CoroutineScope(Dispatchers.Default + SupervisorJob())
        // Diff and send under one lock so deltas reach the client in version order.
        val dispatchLock = Any()
        // debounceJob and knownWindowIds are only touched on the accessibility
        // callback thread; lastEventTime is also read by the coroutines below.
        var debounceJob: Job? = null
        val lastEventTime = AtomicLong(0L)
        var knownWindowIds = emptySet<Int>()

        sink = sink@{ event ->
            Diagnostics.emitA11yReceived(
                eventType   = event.eventType,
                packageName = event.packageName?.toString().orEmpty(),
                className   = event.className?.toString().orEmpty(),
            )

            val isWindowTransition =
                event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED ||
                event.eventType == AccessibilityEvent.TYPE_WINDOWS_CHANGED

            // Window transition events fire with no source on navigation and dialog
            // appearances - let them through. Everything else with no source is noise.
            if (event.source == null && !isWindowTransition) return@sink

            lastEventTime.set(System.currentTimeMillis())
            debounceJob?.cancel()

            if (isWindowTransition) {
                // Derive package from new windows on WINDOWS_CHANGED (window-layer approach -
                // locale-independent, fires before content diffs arrive), or fall back to
                // event.packageName on WINDOW_STATE_CHANGED.
                val pkg = if (event.eventType == AccessibilityEvent.TYPE_WINDOWS_CHANGED) {
                    val currentWindows = uiAuto.windows ?: emptyList()
                    val currentIds = currentWindows.map { it.id }.toSet()
                    val newPkg = currentWindows
                        .filter { it.id !in knownWindowIds }
                        .firstNotNullOfOrNull { it.root?.packageName?.toString() }
                        ?: event.packageName?.toString() ?: ""
                    knownWindowIds = currentIds
                    newPkg
                } else {
                    event.packageName?.toString() ?: ""
                }

                // Screen transitions need immediate notification - don't wait for idle.
                debounceJob = scope.launch {
                    synchronized(dispatchLock) {
                        dispatchEvent(onInvalidate(), emit, pkg, isWindowTransition = true)
                    }
                }
            } else {
                // All other events: coalesce until the UI goes quiet for IDLE_MS,
                // or unconditionally after MAX_COALESCE_MS to bound animation storms.
                val capturedLastEventTime = lastEventTime.get()
                debounceJob = scope.launch {
                    val deadline = capturedLastEventTime + MAX_COALESCE_MS
                    while (true) {
                        delay(IDLE_MS)
                        val idle = System.currentTimeMillis() - lastEventTime.get() >= IDLE_MS
                        val overdue = System.currentTimeMillis() >= deadline
                        if (idle || overdue) break
                    }
                    while (holds.get() > 0) delay(IDLE_MS)
                    synchronized(dispatchLock) {
                        dispatchEvent(onInvalidate(), emit)
                    }
                }
            }
        }

        // Watchdog: catches tree changes that no AccessibilityEvent fires for
        // (notably Compose contentDescription driven by Modifier.semantics).
        // Skips when an event fired recently so it doesn't double-emit with
        // the debounced event-driven path.
        scope.launch {
            while (true) {
                delay(POLL_INTERVAL_MS)
                if (System.currentTimeMillis() - lastEventTime.get() < POLL_QUIESCE_MS) continue
                if (holds.get() > 0) continue
                synchronized(dispatchLock) {
                    val delta = onPoll()
                    if (delta.diffs.isNotEmpty()) dispatchEvent(delta, emit)
                }
            }
        }

        return object : Handle {
            override fun flush(): Int = synchronized(dispatchLock) {
                val delta = onPoll()
                if (delta.diffs.isNotEmpty()) dispatchEvent(delta, emit)
                delta.treeVersion
            }

            override fun close() {
                sink = null
                scope.cancel()
                attached.set(false)
            }
        }
    }

    private fun dispatchEvent(
        delta: TreeDelta,
        emit: (UIEvent) -> Unit,
        eventPackage: String = "",
        isWindowTransition: Boolean = false,
    ) {
        try {
            val diffs = delta.diffs
            val destination = if (isWindowTransition) extractDestination(diffs) else null
            val type = if (destination != null) UIEvent.Type.NAVIGATION else typeFromDiffs(diffs)
            val builder = UIEvent.newBuilder()
                .setType(type)
                .setTimestamp(System.currentTimeMillis())
                .addAllDiffs(diffs)
                .setBaseVersion(delta.baseVersion)
                .setTreeVersion(delta.treeVersion)
            if (eventPackage.isNotEmpty()) builder.setEventPackage(eventPackage)
            if (destination != null) builder.setDestination(destination)
            emit(builder.build())
        } catch (e: Exception) {
            // Flow channel closed - listener will be GC'd. Log so `adb logcat -s tetrip`
            // shows when listeners are firing into a closed flow (indicates a leaked scope).
            Log.w("tetrip", "dispatchEvent failed", e)
        }
    }

    /**
     * Scans ADDED diffs for the last node whose resource_id matches the screen-identifier
     * pattern, strips the package prefix (e.g. "com.example:id/screen_list" → "screen_list"),
     * and returns it as the incoming navigation destination. Returns null when no match is found
     * (non-navigation window events such as dialogs or IME appearances).
     */
    private fun extractDestination(diffs: List<NodeDiff>): String? =
        diffs.filter { it.kind == NodeDiff.Kind.ADDED }
            .mapNotNull { diff ->
                val id = diff.node?.resourceId?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
                val stripped = id.substringAfterLast(":id/").ifEmpty { id }
                stripped.takeIf { SCREEN_ID.containsMatchIn(it) }
            }
            .lastOrNull()

    /**
     * Derives a semantic event type from the diff set rather than from the raw
     * Android event type (which is unreliable - TYPE_WINDOW_CONTENT_CHANGED fires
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
                val anyTextChange = diffs.any { it.node.text.isNotEmpty() }
                if (anyTextChange) UIEvent.Type.TEXT_CHANGED else UIEvent.Type.NODE_APPEARED
            }
        }
    }
}
