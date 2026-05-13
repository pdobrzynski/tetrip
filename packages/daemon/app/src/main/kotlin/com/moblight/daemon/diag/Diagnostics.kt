package com.moblight.daemon.diag

import android.os.SystemClock
import com.moblight.daemon.proto.AccessibilityEventReceived
import com.moblight.daemon.proto.ActionFinished
import com.moblight.daemon.proto.ActionStarted
import com.moblight.daemon.proto.BatchStep
import com.moblight.daemon.proto.DiagnosticCategory
import com.moblight.daemon.proto.DiagnosticEvent
import com.moblight.daemon.proto.DiffProduced
import com.moblight.daemon.proto.TreeInvalidated
import com.moblight.daemon.proto.WaitResolved
import com.moblight.daemon.proto.WaitStarted
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow

/**
 * Central diagnostics bus. All emission sites push DiagnosticEvent here; the
 * bus fans out to (a) per-category ring buffers (for replay on subscribe) and
 * (b) a hot SharedFlow consumed by DiagnosticsService for live streaming.
 *
 * Hot-path discipline:
 *  - [enabled] short-circuits emission. It reads the SharedFlow's
 *    subscriptionCount: when no client has opened the StreamDiagnostics RPC,
 *    every emit site bails on a single volatile read with no allocation.
 *  - Ring buffers are bounded ArrayDeques (one per category); old events are
 *    evicted on overflow. No unbounded growth.
 *  - All allocation is confined to the emit path.
 *
 * Gating model: emission is driven by **subscribers**, not a system property.
 * Android's `adb shell setprop` rejects unregistered property names, and JVM
 * `System.getProperty()` lives in a different namespace anyway. So instead,
 * the client opts in by opening StreamDiagnostics (controlled by the client's
 * own `MOBLIGHT_DIAG=1` env var). [forceEnabled] is a manual override for
 * tests that emit synchronously without a subscriber attached.
 */
object Diagnostics {

    // Per-category ring buffer sizes. Tunable independently because event
    // rates differ wildly: a11y is high-frequency, locator/wait are sparse.
    private val capacities: Map<DiagnosticCategory, Int> = mapOf(
        DiagnosticCategory.DIAG_ACTION  to 1_000,
        DiagnosticCategory.DIAG_A11Y    to 5_000,
        DiagnosticCategory.DIAG_TREE    to 5_000,
        DiagnosticCategory.DIAG_WAIT    to 1_000,
        DiagnosticCategory.DIAG_LOCATOR to 2_000,
        DiagnosticCategory.DIAG_BATCH   to 1_000,
    )

    private val buffers: Map<DiagnosticCategory, ArrayDeque<DiagnosticEvent>> =
        capacities.mapValues { ArrayDeque(it.value) }

    private val live: MutableSharedFlow<DiagnosticEvent> =
        MutableSharedFlow(extraBufferCapacity = 1024)

    /** Live stream consumed by DiagnosticsService. */
    val events: SharedFlow<DiagnosticEvent> = live.asSharedFlow()

    /** Tests can force emission on without an active gRPC subscriber. */
    @Volatile
    var forceEnabled: Boolean = false

    /**
     * True when emission should run: a gRPC subscriber is attached, or a test
     * has flipped [forceEnabled]. Read on every emit site — keep it a fast
     * volatile read.
     */
    val enabled: Boolean
        get() = forceEnabled || live.subscriptionCount.value > 0

    /** Test helper. Production code never calls this. */
    fun setEnabled(value: Boolean) { forceEnabled = value }

    /** Monotonic timestamp, same clock domain across all daemon emission sites. */
    fun monoNs(): Long = SystemClock.elapsedRealtimeNanos()

    /**
     * Inline emit guard: when disabled, [build] is never invoked, so callers
     * pay only a single volatile read on the hot path.
     */
    inline fun maybeEmit(build: () -> DiagnosticEvent) {
        if (!enabled) return
        emit(build())
    }

    fun emit(event: DiagnosticEvent) {
        if (!enabled) return
        val ring = buffers[event.category] ?: return
        synchronized(ring) {
            val cap = capacities[event.category] ?: return
            while (ring.size >= cap) ring.removeFirst()
            ring.addLast(event)
        }
        // tryEmit on the hot SharedFlow — if no subscribers / buffer full, drop.
        // Replay on subscribe is served from the ring buffer, not the SharedFlow.
        live.tryEmit(event)
    }

    /** Snapshot of all buffered events, ordered by category then insertion order. */
    fun snapshot(): List<DiagnosticEvent> {
        val out = ArrayList<DiagnosticEvent>()
        for ((_, ring) in buffers) {
            synchronized(ring) { out.addAll(ring) }
        }
        // Stable timeline ordering for replay.
        out.sortBy { it.monoNs }
        return out
    }

    /** Test helper — wipes all ring buffers. */
    fun clear() {
        for ((_, ring) in buffers) synchronized(ring) { ring.clear() }
    }

    // ── ID generation ─────────────────────────────────────────────────────────
    // Short monotonic IDs are cheaper than UUIDs and easier to read in the viewer.
    // Per-kind counters keep collisions impossible without coordination.
    private val actionSeq = AtomicLong(0)
    private val waitSeq   = AtomicLong(0)
    private val batchSeq  = AtomicLong(0)

    fun nextActionId(): String = "a${actionSeq.incrementAndGet()}"
    fun nextWaitId():   String = "w${waitSeq.incrementAndGet()}"
    fun nextBatchId():  String = "b${batchSeq.incrementAndGet()}"

    // ── Convenience emitters ──────────────────────────────────────────────────
    // Each takes only the payload-specific fields; mono_ns, source, category are
    // filled in here. All check `enabled` first so the call site can stay terse.

    fun emitActionStarted(actionId: String, kind: String, target: String = "") {
        if (!enabled) return
        emit(
            DiagnosticEvent.newBuilder()
                .setMonoNs(monoNs())
                .setSource("daemon")
                .setCategory(DiagnosticCategory.DIAG_ACTION)
                .setActionStarted(
                    ActionStarted.newBuilder()
                        .setActionId(actionId).setKind(kind).setTarget(target)
                )
                .build()
        )
    }

    fun emitActionFinished(actionId: String, success: Boolean, error: String, durationNs: Long) {
        if (!enabled) return
        emit(
            DiagnosticEvent.newBuilder()
                .setMonoNs(monoNs())
                .setSource("daemon")
                .setCategory(DiagnosticCategory.DIAG_ACTION)
                .setActionFinished(
                    ActionFinished.newBuilder()
                        .setActionId(actionId).setSuccess(success).setError(error).setDurationNs(durationNs)
                )
                .build()
        )
    }

    fun emitA11yReceived(eventType: Int, packageName: String, className: String) {
        if (!enabled) return
        emit(
            DiagnosticEvent.newBuilder()
                .setMonoNs(monoNs())
                .setSource("daemon")
                .setCategory(DiagnosticCategory.DIAG_A11Y)
                .setA11YReceived(
                    AccessibilityEventReceived.newBuilder()
                        .setEventType(eventType).setPackageName(packageName).setClassName(className)
                )
                .build()
        )
    }

    fun emitTreeInvalidated(reason: String) {
        if (!enabled) return
        emit(
            DiagnosticEvent.newBuilder()
                .setMonoNs(monoNs())
                .setSource("daemon")
                .setCategory(DiagnosticCategory.DIAG_TREE)
                .setTreeInvalidated(TreeInvalidated.newBuilder().setReason(reason))
                .build()
        )
    }

    fun emitDiffProduced(added: Int, removed: Int, changed: Int, durationNs: Long, nodeCount: Int) {
        if (!enabled) return
        emit(
            DiagnosticEvent.newBuilder()
                .setMonoNs(monoNs())
                .setSource("daemon")
                .setCategory(DiagnosticCategory.DIAG_TREE)
                .setDiffProduced(
                    DiffProduced.newBuilder()
                        .setAddedCount(added).setRemovedCount(removed).setChangedCount(changed)
                        .setDurationNs(durationNs).setNodeCount(nodeCount)
                )
                .build()
        )
    }

    fun emitWaitStarted(waitId: String, kind: String, target: String = "", timeoutMs: Int = 0) {
        if (!enabled) return
        emit(
            DiagnosticEvent.newBuilder()
                .setMonoNs(monoNs())
                .setSource("daemon")
                .setCategory(DiagnosticCategory.DIAG_WAIT)
                .setWaitStarted(
                    WaitStarted.newBuilder()
                        .setWaitId(waitId).setKind(kind).setTarget(target).setTimeoutMs(timeoutMs)
                )
                .build()
        )
    }

    fun emitWaitResolved(waitId: String, success: Boolean, reason: String, durationNs: Long) {
        if (!enabled) return
        emit(
            DiagnosticEvent.newBuilder()
                .setMonoNs(monoNs())
                .setSource("daemon")
                .setCategory(DiagnosticCategory.DIAG_WAIT)
                .setWaitResolved(
                    WaitResolved.newBuilder()
                        .setWaitId(waitId).setSuccess(success).setReason(reason).setDurationNs(durationNs)
                )
                .build()
        )
    }

    fun emitBatchStep(batchId: String, index: Int, kind: String) {
        if (!enabled) return
        emit(
            DiagnosticEvent.newBuilder()
                .setMonoNs(monoNs())
                .setSource("daemon")
                .setCategory(DiagnosticCategory.DIAG_BATCH)
                .setBatchStep(BatchStep.newBuilder().setBatchId(batchId).setIndex(index).setKind(kind))
                .build()
        )
    }
}
