package com.tetrip.daemon.server

import android.app.UiAutomation
import android.content.Context
import android.os.SystemClock
import com.tetrip.daemon.bridge.AccessibilityStream
import com.tetrip.daemon.bridge.AppFailureWatcher
import com.tetrip.daemon.bridge.ConfigurationWatcher
import com.tetrip.daemon.bridge.GestureExecutor
import com.tetrip.daemon.bridge.KeyboardHider
import com.tetrip.daemon.bridge.NotificationWatcher
import com.tetrip.daemon.bridge.TreeCache
import com.tetrip.daemon.bridge.UiAutomationBridge
import com.tetrip.daemon.capture.ScreenCapture
import com.tetrip.daemon.diag.Diagnostics
import com.tetrip.daemon.diag.DiagnosticsStream
import com.tetrip.daemon.proto.*
import io.grpc.Status
import io.grpc.StatusException
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull

/** Upper bound for awaitTextApplied - a field whose text does not change (same value typed) waits this long. */
private const val TEXT_APPLY_WAIT_MS = 1_000L

/**
 * A target is stable - safe to act on - once the UI sent no accessibility event
 * for this long, or its bounds read the same for this long. Compose reports
 * positions in ~100ms batches; a tap on a target still sliding in (a screen
 * transition, a scroll) lands where it is no longer.
 */
private const val STABLE_MS = 150L

/**
 * After a scroll of its own the daemon ignores quiet: a device may report a
 * smooth scroll in sparse batches (Samsung), and a tap during the scroll only
 * stops it. The target's bounds must read the same for this long instead.
 */
private const val SCROLL_STABLE_MS = 250L

/** Upper bound for the scroll RPC's wait for its list to stop moving (see awaitScrollEnd). */
private const val SCROLL_END_MAX_MS = 2_000L

/**
 * How fast a drag scroll moves the finger: 8 px per ms, a screen in about
 * 0.3s. The tree is read only between strokes (see dragToward), and the
 * content follows the finger without animating, so a fast finger only means
 * larger steps per frame.
 */
private const val DRAG_MS_PER_PX = 0.125f

/** One step of a drag: a frame. */
private const val DRAG_FRAME_MS = 16L

/** A drag starts this far from the screen's edges, where a touch starts the system's back or home gesture. */
private const val EDGE_MARGIN_DP = 48f

class DeviceServiceImpl(
    private val uiAuto: UiAutomation,
    context: Context,
    private val daemonVersion: String,
) : DeviceServiceGrpcKt.DeviceServiceCoroutineImplBase() {

    private val bridge       = UiAutomationBridge(uiAuto, context) { onUiActivity() }
    private val gestures     = GestureExecutor(uiAuto, bridge)
    private val cache        = TreeCache(bridge)
    private val capture      = ScreenCapture(uiAuto, context)
    private val configuration = ConfigurationWatcher(context)
    private val edgeMarginPx = (context.resources.displayMetrics.density * EDGE_MARGIN_DP).toInt()
    private val touchSlop = android.view.ViewConfiguration.get(context).scaledTouchSlop.toFloat()
    // Signals executeWait to re-check immediately instead of sleeping through its poll interval.
    private val eventSignal  = MutableSharedFlow<Unit>(extraBufferCapacity = 64)
    // When the UI last changed (uptime ms): an accessibility event, a target or
    // window found moved without one, or a window transition that just ended
    // (UiAutomationBridge.movedSinceWalk, .windowRoots, .awaitWindowTransitions) - see STABLE_MS.
    @Volatile private var lastUiEventAt = 0L
    init {
        AccessibilityStream.install(uiAuto) { onUiActivity() }
    }

    private fun onUiActivity() {
        lastUiEventAt = SystemClock.uptimeMillis()
        eventSignal.tryEmit(Unit)
    }

    // One input-injecting action at a time, across every caller (parallel taps
    // from a test, the inspector next to a test): interleaved MotionEvents
    // would make gestures nobody asked for. Not reentrant - taken only at the
    // RPC entry points below.
    private val inputLock = Mutex()

    // The client's event stream, while one is attached.
    @Volatile private var stream: AccessibilityStream.Handle? = null

    // Whether the client holding the event stream wants the soft keyboard kept hidden.
    @Volatile private var keepKeyboardHidden = false

    /** The keyboard is kept hidden only while a client holds the event stream and asks for it. */
    private fun applyKeyboardMode() = KeyboardHider.keepHidden(stream != null && keepKeyboardHidden)

    // Where app crashes/ANRs go, while a client holds the event stream.
    @Volatile private var onAppFailure: ((AppFailure) -> Unit)? = null

    // Started once and never closed: up to API 29, closing the read end of an
    // executeShellCommand pipe while the command still writes crashes the
    // `am instrument` process that owns the UiAutomation connection.
    init {
        try {
            AppFailureWatcher(uiAuto).start { failure -> onAppFailure?.invoke(failure) }
        } catch (e: Exception) {
            android.util.Log.w("tetrip", "could not start app failure watcher", e)
        }
    }

    /**
     * Streams the UI as it is after an action and returns that stream version,
     * so the client can wait for its cache to catch up before reading it.
     * 0 when no client holds the event stream.
     */
    private fun settledVersion(): Int = stream?.flush() ?: 0

    private suspend inline fun timed(
        kind: String,
        target: String = "",
        block: () -> ActionResult.Builder,
    ): ActionResult = inputLock.withLock {
        val actionId = if (Diagnostics.enabled) Diagnostics.nextActionId() else ""
        val t0Ns     = if (Diagnostics.enabled) Diagnostics.monoNs() else 0L
        if (Diagnostics.enabled) Diagnostics.emitActionStarted(actionId, kind, target)

        val t0 = System.currentTimeMillis()
        val result = block().setStartedAt(t0).setFinishedAt(System.currentTimeMillis())
            .setTreeVersion(settledVersion()).build()

        if (Diagnostics.enabled) {
            Diagnostics.emitActionFinished(actionId, result.success, result.error, Diagnostics.monoNs() - t0Ns)
        }
        result
    }

    override suspend fun tap(request: TapRequest): ActionResult = timed("tap") {
        ActionResult.newBuilder().setSuccess(afterWindowTransitions { gestures.tap(request.x, request.y) })
    }

    override suspend fun type(request: TypeRequest): ActionResult = timed("type") {
        ActionResult.newBuilder().setSuccess(gestures.type(request.text))
    }

    override suspend fun typeIntoNth(request: TypeIntoNthRequest): ActionResult = timed("type_nth") {
        ActionResult.newBuilder().setSuccess(gestures.typeIntoNth(request.index, request.text))
    }

    override suspend fun longPress(request: TapRequest): ActionResult = timed("long_press") {
        ActionResult.newBuilder().setSuccess(afterWindowTransitions { gestures.longPress(request.x, request.y) })
    }

    override suspend fun goBack(request: Empty): ActionResult = timed("go_back") {
        ActionResult.newBuilder().setSuccess(gestures.goBack())
    }

    override suspend fun hideKeyboard(request: Empty): ActionResult = timed("hide_keyboard") {
        ActionResult.newBuilder().setSuccess(gestures.hideKeyboard())
    }

    override suspend fun scroll(request: ScrollRequest): ActionResult = timed("scroll", request.nodeKey) {
        val tree = cache.get()
        val target = if (request.nodeKey.isEmpty()) null else findNode(tree, request.nodeKey)
        val container = ScrollTargets.containerFor(tree.nodesList, target) ?: return@timed ActionResult.newBuilder().setSuccess(false)
        val deadline = System.currentTimeMillis() + SCROLL_END_MAX_MS
        val moved = when (dragToward(container, request.forward, deadline, maxStrokes = 1) { null }) {
            Drag.Moved -> true.also { awaitScrollEnd(container, STABLE_MS) }
            Drag.Found -> true
            Drag.Stuck, Drag.NoLane ->
                gestures.scroll(container, request.forward).also { if (it) awaitScrollEnd(container, SCROLL_STABLE_MS) }
        }
        ActionResult.newBuilder().setSuccess(moved)
    }

    /**
     * Returns once what [container] holds reads the same for [stableMs]: its
     * scroll animation is over (quiet says nothing - a device may report it in
     * sparse batches). A lazy list re-lays out its rows as it moves, so a tree
     * read mid-scroll can show a row's children outside it. Where the node cache
     * can be dropped, the last read is from the app itself. At most
     * SCROLL_END_MAX_MS, for a list that never stops (an auto-advancing carousel).
     */
    private suspend fun awaitScrollEnd(container: AccessibilityNode, stableMs: Long) {
        val until = SystemClock.uptimeMillis() + SCROLL_END_MAX_MS
        var last: List<String>? = null
        var since = 0L
        var confirmed = false
        while (SystemClock.uptimeMillis() < until) {
            cache.invalidate()
            val rows = ScrollTargets.contentOf(cache.get().nodesList, container)
            val now = SystemClock.uptimeMillis()
            if (rows != last) {
                last = rows
                since = now
                confirmed = false
            } else if (now - since >= stableMs) {
                if (confirmed || !bridge.dropNodeCache()) return
                confirmed = true
                continue
            }
            withTimeoutOrNull(50L) { eventSignal.first() }
        }
    }

    /** What dragToward did. */
    private enum class Drag {
        /** The target is shown whole; the finger is up. */
        Found,
        /** The content moved, but the target did not come into view. */
        Moved,
        /** A whole stroke moved nothing: the end of the list, or a list that ignores drags. */
        Stuck,
        /** Nowhere safe to put a finger down (see ScrollTargets.dragLane). */
        NoLane,
    }

    /**
     * Scrolls [container] by dragging its content, up to [maxStrokes] strokes,
     * until [find] gives a node shown whole. A page action hands the motion to
     * the app's animation, which has to end before anything on screen can be
     * trusted; a drag moves the content exactly as far as the finger, and stops
     * with it (GestureExecutor.liftStill). The tree is read only between strokes:
     * while content moves, a View app reports every frame, and a read of a large
     * screen takes longer than a stroke.
     *  - A target already in the tree, off screen, says how far away it is
     *    (ScrollTargets.distanceToShow): the strokes cover that distance, in its
     *    direction, then one read checks. The caller first asks the app to show
     *    such a target itself (ACTION_SHOW_ON_SCREEN); this is for an app that
     *    does not, and near the end of a list it can pull the list past its end.
     *  - Otherwise (a lazy list has not made it yet) one stroke goes [forward]
     *    by less than the container's length, so nothing is skipped, then a read.
     * Leaves stability to the caller: a list that snaps moves on after the lift.
     */
    private suspend fun dragToward(
        container: AccessibilityNode,
        forward: Boolean,
        deadline: Long,
        maxStrokes: Int,
        find: (AccessibilityTree) -> AccessibilityNode?,
    ): Drag {
        val horizontal = ScrollTargets.scrollsSideways(container)
        val windowPath = container.nodeKey.substringAfterLast(':').substringBefore('/')
        fun shownWhole(tree: AccessibilityTree, towards: Boolean): Boolean =
            find(tree)?.let { it.visible && !ScrollTargets.clippedAtLeading(it, container, horizontal, towards) } == true

        var tree = cache.get()
        var before = ScrollTargets.contentOf(tree.nodesList, container)
        var strokes = 0
        while (strokes < maxStrokes && System.currentTimeMillis() < deadline) {
            val planned = find(tree)?.let { ScrollTargets.distanceToShow(it, container, horizontal) }
            val towards = planned?.let { it > 0 } ?: forward
            // Content distance still to cover; without a plan, one stroke's worth.
            var remaining = planned?.let { kotlin.math.abs(it) } ?: Float.MAX_VALUE
            // The lane is picked once for the run: the container stays put while its content moves.
            bridge.awaitWindowTransitions()
            val window = bridge.windowRoots().firstOrNull { it.path == windowPath } ?: return Drag.NoLane
            val lane = ScrollTargets.dragLane(
                tree.nodesList, container, towards,
                window.display.toBox(), window.coveredBy.map { it.toBox() }, edgeMarginPx,
            ) ?: return Drag.NoLane
            do {
                strokes++
                remaining -= AccessibilityStream.holdWhile { stroke(lane, horizontal, remaining) } ?: return Drag.NoLane
            } while (planned != null && remaining >= 1f && strokes < maxStrokes && System.currentTimeMillis() < deadline)

            cache.invalidate()
            tree = cache.get()
            if (shownWhole(tree, towards)) return Drag.Found
            var after = ScrollTargets.contentOf(tree.nodesList, container)
            // Unchanged may only mean the app has not reported the move yet: read the nodes from the app.
            if (after == before && bridge.dropNodeCache()) {
                cache.invalidate()
                tree = cache.get()
                if (shownWhole(tree, towards)) return Drag.Found
                after = ScrollTargets.contentOf(tree.nodesList, container)
            }
            if (after == before) return Drag.Stuck
            before = after
        }
        return Drag.Moved
    }

    /**
     * Moves [container]'s content [distance] pixels (signed as
     * ScrollTargets.distanceToShow) by dragging, with no reads in between.
     * False when there is nowhere safe to put a finger down.
     */
    private suspend fun dragBy(tree: AccessibilityTree, container: AccessibilityNode, distance: Float, deadline: Long): Boolean {
        val horizontal = ScrollTargets.scrollsSideways(container)
        val windowPath = container.nodeKey.substringAfterLast(':').substringBefore('/')
        bridge.awaitWindowTransitions()
        val window = bridge.windowRoots().firstOrNull { it.path == windowPath } ?: return false
        val lane = ScrollTargets.dragLane(
            tree.nodesList, container, distance > 0,
            window.display.toBox(), window.coveredBy.map { it.toBox() }, edgeMarginPx,
        ) ?: return false
        var remaining = kotlin.math.abs(distance)
        while (remaining >= 1f && System.currentTimeMillis() < deadline) {
            remaining -= AccessibilityStream.holdWhile { stroke(lane, horizontal, remaining) } ?: return false
        }
        return true
    }

    /**
     * Drags along [lane], at most far enough to move the content [distance]
     * pixels, and lifts without a fling. The content lags the finger by the
     * touch slop - the distance a finger travels before a drag counts as one -
     * so the finger goes that much further. Returns how far the content moved,
     * or null when the touch could not be injected.
     */
    private suspend fun stroke(lane: ScrollTargets.Lane, horizontal: Boolean, distance: Float): Float? {
        val laneLength = kotlin.math.abs(if (horizontal) lane.x2 - lane.x1 else lane.y2 - lane.y1)
        val finger = minOf(laneLength, distance + touchSlop)
        val share = finger / laneLength
        val x2 = lane.x1 + (lane.x2 - lane.x1) * share
        val y2 = lane.y1 + (lane.y2 - lane.y1) * share
        val steps = (DRAG_MS_PER_PX * finger / DRAG_FRAME_MS).toInt().coerceAtLeast(2)

        val touch = gestures.touchDown(lane.x1, lane.y1) ?: return null
        for (step in 1..steps) {
            val t = step.toFloat() / steps
            gestures.touchMove(touch, lane.x1 + (x2 - lane.x1) * t, lane.y1 + (y2 - lane.y1) * t)
            delay(DRAG_FRAME_MS)
        }
        gestures.liftStill(touch)
        return (finger - touchSlop).coerceAtLeast(0f)
    }

    private fun android.graphics.Rect.toBox() = ScrollTargets.Box(left, top, right, bottom)

    override suspend fun pressKey(request: PressKeyRequest): ActionResult = timed("press_key", request.key) {
        val ok = gestures.pressKey(request.key)
        ActionResult.newBuilder().setSuccess(ok)
            .apply { if (!ok) setError("Unknown key name: '${request.key}'") }
    }

    override suspend fun clearText(request: ClearTextRequest): ActionResult = timed("clear_text") {
        val ok = gestures.clearText(request.index)
        ActionResult.newBuilder().setSuccess(ok)
            .apply { if (!ok) setError("No editable field at index ${request.index}") }
    }

    override suspend fun swipe(request: SwipeRequest): ActionResult = timed("swipe") {
        ActionResult.newBuilder().setSuccess(afterWindowTransitions { gestures.swipe(request.x1, request.y1, request.x2, request.y2, request.ms) })
    }

    override suspend fun hello(request: HelloRequest): HelloResponse =
        HelloResponse.newBuilder()
            .setProtocol(Protocol.VERSION)
            .setVersion(daemonVersion)
            .setSdkInt(android.os.Build.VERSION.SDK_INT)
            .addAllCapabilities(Protocol.CAPABILITIES)
            .setHealthy(isUiAutomationConnected())
            .build()

    /**
     * The UiAutomation connection belongs to the `am instrument` process that
     * started the daemon; if that dies, every UiAutomation call throws.
     */
    private fun isUiAutomationConnected(): Boolean =
        try {
            uiAuto.serviceInfo != null
        } catch (e: IllegalStateException) {
            false
        }

    override suspend fun getKeyboard(request: Empty): KeyboardState = keyboardState()

    override suspend fun setKeyboard(request: KeyboardMode): KeyboardState {
        keepKeyboardHidden = request.keepHidden
        applyKeyboardMode()
        return keyboardState()
    }

    private fun keyboardState(): KeyboardState = KeyboardState.newBuilder()
        .setVisible(gestures.isKeyboardShown())
        .setKeptHidden(KeyboardHider.isHiding())
        .build()

    override suspend fun awaitConfiguration(request: ConfigurationQuery): ActionResult {
        val timeoutMs = if (request.timeoutMs > 0) request.timeoutMs.toLong() else 5_000L
        val matched = configuration.await(request, timeoutMs)
        return ActionResult.newBuilder()
            .setSuccess(matched)
            .setError(if (matched) "" else "the configuration did not change within ${timeoutMs}ms")
            .build()
    }

    override suspend fun awaitNotificationChange(request: NotificationChangeQuery): NotificationChangeResult {
        val changes = NotificationWatcher.await(request.after, request.timeoutMs.toLong().coerceAtLeast(0))
        return NotificationChangeResult.newBuilder().setAvailable(changes != null).setChanges(changes ?: 0).build()
    }

    override suspend fun screenshot(request: Empty): ScreenshotResult =
        capture.takeJpeg()

    override suspend fun getTree(request: Empty): AccessibilityTree =
        cache.snapshotForClient()

    override suspend fun batchActions(request: BatchRequest): BatchResult = inputLock.withLock {
        val results = mutableListOf<ActionResult>()
        val batchId = if (Diagnostics.enabled) Diagnostics.nextBatchId() else ""

        for ((index, action) in request.actionsList.withIndex()) {
            if (Diagnostics.enabled) {
                Diagnostics.emitBatchStep(batchId, index, action.kindCase.name.lowercase())
            }
            val result = when (action.kindCase) {
                BatchAction.KindCase.TAP          -> ActionResult.newBuilder()
                    .setSuccess(afterWindowTransitions { gestures.tap(action.tap.x, action.tap.y) }).build()
                BatchAction.KindCase.LONG_PRESS   -> ActionResult.newBuilder()
                    .setSuccess(afterWindowTransitions { gestures.longPress(action.longPress.x, action.longPress.y) }).build()
                BatchAction.KindCase.TYPE_TEXT    -> ActionResult.newBuilder()
                    .setSuccess(gestures.type(action.typeText.text)).build()
                BatchAction.KindCase.TYPE_NTH     -> ActionResult.newBuilder()
                    .setSuccess(gestures.typeIntoNth(action.typeNth.index, action.typeNth.text)).build()
                BatchAction.KindCase.SWIPE        -> action.swipe.let { s ->
                    ActionResult.newBuilder()
                        .setSuccess(afterWindowTransitions { gestures.swipe(s.x1, s.y1, s.x2, s.y2, s.ms) }).build()
                }
                BatchAction.KindCase.GO_BACK      -> ActionResult.newBuilder()
                    .setSuccess(gestures.goBack()).build()
                BatchAction.KindCase.HIDE_KEYBOARD -> ActionResult.newBuilder()
                    .setSuccess(gestures.hideKeyboard()).build()
                BatchAction.KindCase.WAIT         -> executeWait(action.wait)
                BatchAction.KindCase.TAP_BY_KEY   -> executeTapByKey(action.tapByKey.nodeKey, longPress = false)
                BatchAction.KindCase.LONG_PRESS_BY_KEY -> executeTapByKey(action.longPressByKey.nodeKey, longPress = true)
                BatchAction.KindCase.INTERACT     -> interact(action.interact, settle = false).let { r ->
                    ActionResult.newBuilder().setSuccess(r.success).setError(r.error)
                        .setStartedAt(r.startedAt).setFinishedAt(r.finishedAt).build()
                }
                else -> ActionResult.newBuilder().setSuccess(false)
                    .setError("Unknown action kind").build()
            }

            results.add(result)

            if (!result.success) {
                return@withLock BatchResult.newBuilder()
                    .setSuccess(false)
                    .setFailedAt(index)
                    .setError(result.error)
                    .addAllResults(results)
                    .setTreeVersion(settledVersion())
                    .build()
            }
        }

        BatchResult.newBuilder()
            .setSuccess(true)
            .setFailedAt(-1)
            .addAllResults(results)
            .setTreeVersion(settledVersion())
            .build()
    }

    private suspend fun executeWait(wait: WaitCondition): ActionResult {
        val timeoutMs = if (wait.timeoutMs > 0) wait.timeoutMs.toLong() else 5_000L
        val target    = if (wait.hasQuery()) describeQuery(wait.query) else wait.nodeKey
        fun lookup(tree: AccessibilityTree) =
            if (wait.hasQuery()) findNodeByQuery(tree, wait.query) else findNode(tree, wait.nodeKey)
        val waitId    = if (Diagnostics.enabled) Diagnostics.nextWaitId() else ""
        val t0Ns      = if (Diagnostics.enabled) Diagnostics.monoNs() else 0L

        fun finish(success: Boolean, reason: String) {
            if (Diagnostics.enabled) {
                Diagnostics.emitWaitResolved(waitId, success, reason, Diagnostics.monoNs() - t0Ns)
            }
        }

        return when (wait.kind) {
            WaitCondition.Kind.DELAY -> {
                if (Diagnostics.enabled) {
                    Diagnostics.emitWaitStarted(waitId, "delay", target = "", timeoutMs = wait.delayMs)
                }
                delay(wait.delayMs.toLong().coerceAtLeast(0))
                finish(true, "matched")
                ActionResult.newBuilder().setSuccess(true).build()
            }
            WaitCondition.Kind.NODE_VISIBLE -> {
                if (Diagnostics.enabled) {
                    Diagnostics.emitWaitStarted(waitId, "node_visible", target, timeoutMs.toInt())
                }
                val deadline = System.currentTimeMillis() + timeoutMs
                while (System.currentTimeMillis() < deadline) {
                    cache.invalidate()
                    val node = lookup(cache.get())
                    if (node != null && node.visible) {
                        finish(true, "matched")
                        return ActionResult.newBuilder().setSuccess(true).build()
                    }
                    // Wait for an accessibility event rather than sleeping a fixed interval.
                    // Falls back to 50ms if no event fires (safety net for missed events).
                    val remaining = deadline - System.currentTimeMillis()
                    if (remaining <= 0) break
                    withTimeoutOrNull(minOf(remaining, 50L)) { eventSignal.first() }
                }
                finish(false, "timeout")
                ActionResult.newBuilder().setSuccess(false)
                    .setError("Timed out after ${timeoutMs}ms waiting for node visible: $target")
                    .build()
            }
            WaitCondition.Kind.NODE_HIDDEN -> {
                if (Diagnostics.enabled) {
                    Diagnostics.emitWaitStarted(waitId, "node_hidden", target, timeoutMs.toInt())
                }
                val deadline = System.currentTimeMillis() + timeoutMs
                while (System.currentTimeMillis() < deadline) {
                    cache.invalidate()
                    val node = lookup(cache.get())
                    if (node == null || !node.visible) {
                        finish(true, "matched")
                        return ActionResult.newBuilder().setSuccess(true).build()
                    }
                    val remaining = deadline - System.currentTimeMillis()
                    if (remaining <= 0) break
                    withTimeoutOrNull(minOf(remaining, 50L)) { eventSignal.first() }
                }
                finish(false, "timeout")
                ActionResult.newBuilder().setSuccess(false)
                    .setError("Timed out after ${timeoutMs}ms waiting for node hidden: $target")
                    .build()
            }
            else -> {
                finish(false, "unknown_kind")
                ActionResult.newBuilder().setSuccess(false)
                    .setError("Unknown wait kind: ${wait.kind}").build()
            }
        }
    }

    /**
     * Invalidates the cache, walks the fresh tree, finds the node by key, and
     * taps (or long-presses) its current center. This is the late-binding
     * counterpart to BatchAction.tap - coordinates are resolved at execution
     * time so preceding actions (e.g. hideKeyboard) that shift the UI don't
     * leave the client aiming at a stale position.
     */
    /**
     * Runs a gesture at fixed coordinates once no window transition is moving
     * what lies under them (see UiAutomationBridge.awaitWindowTransitions).
     */
    private suspend fun <T> afterWindowTransitions(gesture: suspend () -> T): T {
        bridge.awaitWindowTransitions()
        return gesture()
    }

    private suspend fun executeTapByKey(nodeKey: String, longPress: Boolean): ActionResult {
        bridge.awaitWindowTransitions()
        cache.invalidate()
        val node = findNode(cache.get(), nodeKey)
            ?: return ActionResult.newBuilder()
                .setSuccess(false)
                .setError("tapByKey: node not found - $nodeKey")
                .build()
        val cx = (node.bounds.left + node.bounds.right) / 2f
        val cy = (node.bounds.top  + node.bounds.bottom) / 2f
        val ok = if (longPress) gestures.longPress(cx, cy) else gestures.tap(cx, cy)
        return ActionResult.newBuilder().setSuccess(ok).build()
    }

    // ── Interact ──────────────────────────────────────────────────────────────────

    /**
     *
     * 1. Resolve - retries until the node is visible + enabled (+ editable for type/clear).
     * 2. Act     - performs tap / long-press / type / clear.
     * 3. Wait    - waits for the UI to go quiet (no accessibility events for quiet_window_ms),
     *              then checks any explicit post-conditions before returning.
     *
     * The caller passes no coordinates and does zero client-side polling.
     */
    override suspend fun interact(request: InteractRequest): InteractResult =
        inputLock.withLock { interact(request, settle = true) }

    /**
     * [settle] streams the post-action UI and reports its version (see settledVersion).
     * Batch steps skip it: only the batch's final result needs a settled version.
     */
    private suspend fun interact(request: InteractRequest, settle: Boolean): InteractResult {
        val startedAt  = System.currentTimeMillis()
        val timeoutMs  = if (request.wait.timeoutMs > 0) request.wait.timeoutMs.toLong() else 5_000L
        val deadline   = startedAt + timeoutMs

        val actionId = if (Diagnostics.enabled) Diagnostics.nextActionId() else ""
        val t0Ns     = if (Diagnostics.enabled) Diagnostics.monoNs() else 0L
        if (Diagnostics.enabled) {
            Diagnostics.emitActionStarted(actionId, "interact", describeInteractTarget(request))
        }

        fun finishDiag(success: Boolean, error: String) {
            if (Diagnostics.enabled) {
                Diagnostics.emitActionFinished(actionId, success, error, Diagnostics.monoNs() - t0Ns)
            }
        }

        fun fail(msg: String): InteractResult {
            finishDiag(false, msg)
            return InteractResult.newBuilder()
                .setSuccess(false)
                .setError(msg)
                .setStartedAt(startedAt)
                .setFinishedAt(System.currentTimeMillis())
                .setTreeVersion(if (settle) settledVersion() else 0)
                .build()
        }

        // ── 1. Resolve ────────────────────────────────────────────────────────

        val needsEditable = request.actionCase == InteractRequest.ActionCase.TYPE_TEXT ||
                            request.actionCase == InteractRequest.ActionCase.CLEAR_TEXT

        val (node, tree) = when (val resolved = resolveForInteract(request, needsEditable, deadline)) {
            is Resolved.Found -> resolved
            Resolved.Gone -> return InteractResult.newBuilder(
                fail("The UI changed since the target was read: ${describeInteractTarget(request)} names no such element now")
            ).setTargetGone(true).build()
            null -> return fail(
                "Timed out after ${timeoutMs}ms: element not found or not actionable - " +
                describeInteractTarget(request)
            )
        }
        // Position among the editables of the walk the node was resolved from - a later
        // walk (the event stream re-walks on every UI change) holds different node objects.
        fun editableIndex() = tree.nodesList.filter { it.editable }.indexOfFirst { it.nodeKey == node.nodeKey }

        // ── 2. Act ────────────────────────────────────────────────────────────

        val cx = (node.bounds.left + node.bounds.right) / 2f
        val cy = (node.bounds.top  + node.bounds.bottom) / 2f

        val actionOk: Boolean = when (request.actionCase) {
            InteractRequest.ActionCase.TAP ->
                gestures.tap(cx, cy)

            InteractRequest.ActionCase.CLICK ->
                gestures.click(node)

            InteractRequest.ActionCase.LONG_PRESS ->
                gestures.longPress(cx, cy)

            InteractRequest.ActionCase.TYPE_TEXT -> {
                val idx = editableIndex()
                if (idx == -1) return fail("Element is not editable - ${describeInteractTarget(request)}")
                when {
                    request.hasKeyDelayMs() ->
                        gestures.typeKeysIntoNth(idx, request.typeText, request.typeAppend, request.keyDelayMs.toLong())
                    request.typeAppend -> gestures.appendIntoNth(idx, request.typeText)
                    else -> gestures.typeIntoNth(idx, request.typeText)
                }
            }

            InteractRequest.ActionCase.CLEAR_TEXT -> {
                val idx = editableIndex()
                if (idx == -1) return fail("Element is not editable - ${describeInteractTarget(request)}")
                gestures.clearText(idx)
            }

            InteractRequest.ActionCase.SCROLL_CONTENT -> {
                val g    = request.scrollContent
                val dist = if (g.hasDistancePx() && g.distancePx > 0) g.distancePx.toFloat()
                           else if (g.direction == "up" || g.direction == "down")
                               (node.bounds.bottom - node.bounds.top) * 0.6f
                           else
                               (node.bounds.right - node.bounds.left) * 0.6f
                // Content direction is opposite to finger direction.
                val (x2, y2) = when (g.direction) {
                    "down"  -> Pair(cx, cy - dist)
                    "up"    -> Pair(cx, cy + dist)
                    "right" -> Pair(cx - dist, cy)
                    else    -> Pair(cx + dist, cy)  // left
                }
                gestures.swipe(cx, cy, x2, y2, 400)
            }

            InteractRequest.ActionCase.REVEAL -> true

            InteractRequest.ActionCase.SWIPE_FINGER -> {
                val g    = request.swipeFinger
                val dist = if (g.hasDistancePx() && g.distancePx > 0) g.distancePx.toFloat() else 300f
                val (x2, y2) = when (g.direction) {
                    "up"    -> Pair(cx, cy - dist)
                    "down"  -> Pair(cx, cy + dist)
                    "left"  -> Pair(cx - dist, cy)
                    else    -> Pair(cx + dist, cy)  // right
                }
                gestures.swipe(cx, cy, x2, y2, 300)
            }

            InteractRequest.ActionCase.DRAG_TO -> {
                val drag = request.dragTo
                val to = when (val dest = resolveDragDestination(drag, deadline)) {
                    is DragDestination.At -> dest
                    DragDestination.Gone -> return InteractResult.newBuilder(
                        fail("The UI changed since the drag target was read: ${describeDragTarget(drag)} names no such element now")
                    ).setTargetGone(true).build()
                    null -> return fail("Timed out after ${timeoutMs}ms: drag target not found - ${describeDragTarget(drag)}")
                }
                gestures.swipe(cx, cy, to.x, to.y, if (drag.durationMs > 0) drag.durationMs else 1000)
            }

            else -> return fail("No action specified in InteractRequest")
        }

        if (!actionOk) return fail("Action ${request.actionCase} failed on ${describeInteractTarget(request)}")

        if (request.actionCase == InteractRequest.ActionCase.TYPE_TEXT ||
            request.actionCase == InteractRequest.ActionCase.CLEAR_TEXT) {
            awaitTextApplied(node, deadline)
        }

        // ── 3. Wait ───────────────────────────────────────────────────────────

        val waitError = waitForIdle(request.wait, deadline)

        finishDiag(waitError == null, waitError ?: "")

        return InteractResult.newBuilder()
            .setSuccess(waitError == null)
            .apply { if (waitError != null) setError(waitError) }
            .setStartedAt(startedAt)
            .setFinishedAt(System.currentTimeMillis())
            .setTreeVersion(if (settle) settledVersion() else 0)
            .build()
    }

    /**
     * ACTION_SET_TEXT returns once the app has the request, but the field's text
     * reaches the accessibility tree only on the app's next frame - on a slow
     * device later than the idle window. Waits (briefly, best effort) for the
     * text to change, so what the client reads next reflects the edit.
     */
    private suspend fun awaitTextApplied(before: AccessibilityNode, deadline: Long) {
        val until = minOf(deadline, System.currentTimeMillis() + TEXT_APPLY_WAIT_MS)
        while (System.currentTimeMillis() < until) {
            cache.invalidate()
            val now = cache.get().nodesList.find { it.nodeKey == before.nodeKey } ?: return
            if (now.text != before.text) return
            withTimeoutOrNull(minOf(until - System.currentTimeMillis(), 50L).coerceAtLeast(1L)) { eventSignal.first() }
        }
    }

    /**
     * Retries until the node described by [request]'s target is visible, enabled,
     * (and editable if [needsEditable] is true), or [deadline] elapses.
     * Returns the node with the tree walk it was found in, or null on timeout.
     */
    /** What resolveForInteract found; null when it timed out. */
    private sealed interface Resolved {
        data class Found(val node: AccessibilityNode, val tree: AccessibilityTree) : Resolved
        data object Gone : Resolved
    }

    /** Where a drag ends; null when its target did not turn up in time. */
    private sealed interface DragDestination {
        data class At(val x: Float, val y: Float) : DragDestination
        data object Gone : DragDestination
    }

    /**
     * The center of [drag]'s target, once the target has stopped moving: the UI sent no
     * event for STABLE_MS, or the target kept its bounds that long. The dragged element
     * is settled already (resolveForInteract); a drop zone can still be sliding in.
     */
    private suspend fun resolveDragDestination(drag: DragAction, deadline: Long): DragDestination? {
        if (drag.targetCase == DragAction.TargetCase.BOUNDS) {
            val b = drag.bounds
            return DragDestination.At((b.left + b.right) / 2f, (b.top + b.bottom) / 2f)
        }
        fun center(node: AccessibilityNode) =
            DragDestination.At((node.bounds.left + node.bounds.right) / 2f, (node.bounds.top + node.bounds.bottom) / 2f)
        var lastBounds: Rect? = null
        var since = 0L
        while (System.currentTimeMillis() < deadline) {
            cache.invalidate()
            val tree = cache.get()
            val node = when (drag.targetCase) {
                DragAction.TargetCase.NODE_KEY -> findNode(tree, drag.nodeKey)?.takeIf {
                    !drag.hasNodeCheck() || QueryMatcher.matches(listOf(it), drag.nodeCheck).isNotEmpty()
                } ?: return DragDestination.Gone
                DragAction.TargetCase.QUERY -> findNodeByQuery(tree, drag.query)
                else -> return null
            }
            if (node != null) {
                val now = SystemClock.uptimeMillis()
                if (now - lastUiEventAt >= STABLE_MS) return center(node)
                if (node.bounds != lastBounds) {
                    lastBounds = node.bounds
                    since = now
                } else if (now - since >= STABLE_MS) {
                    return center(node)
                }
            }
            withTimeoutOrNull(STABLE_MS) { eventSignal.first() }
        }
        return null
    }

    private fun describeDragTarget(drag: DragAction): String = when (drag.targetCase) {
        DragAction.TargetCase.NODE_KEY -> "node_key=${drag.nodeKey}"
        DragAction.TargetCase.QUERY -> drag.query.toString().replace("\n", " ").trim()
        DragAction.TargetCase.BOUNDS -> "bounds=${drag.bounds.left},${drag.bounds.top},${drag.bounds.right},${drag.bounds.bottom}"
        else -> "(no target)"
    }

    private suspend fun resolveForInteract(
        request: InteractRequest,
        needsEditable: Boolean,
        deadline: Long,
    ): Resolved? {
        val startedAt = System.currentTimeMillis()
        // scrollIntoView goes forward first, turns back at the end of the range,
        // and stops once both ends were reached. A scroll animates, so the tree is
        // re-read only once the UI settles, and the target is checked once more at
        // an end before turning around.
        var forward = true
        var exhausted = false
        var atEnd = false
        // Where the target was last seen, and since when (see STABLE_MS, SCROLL_STABLE_MS).
        var stableBounds: Rect? = null
        var stableSince = 0L
        var scrolled = false
        // A drag stops the content with the finger, but a list that snaps moves on after it.
        var dragged = false
        // Containers scrolled with page actions: no safe place to drag, or a drag moved nothing there.
        val pageOnly = mutableSetOf<String>()
        // Targets already asked to show themselves (ACTION_SHOW_ON_SCREEN), so that is asked once.
        val shown = mutableSetOf<String>()
        // A target cut off at the edge of its container is shown whole once before a
        // touch - its visible sliver may not take the tap - and with scrollIntoView.
        var edgeScrolled = false
        // A walk is many IPCs, not one snapshot: when the UI changes during it (a list
        // relaid out as a page arrives) it can miss nodes, so a target missing from a
        // walk an event interrupted is read once more before scrolling past it.
        var reread = false

        fun target(tree: AccessibilityTree): AccessibilityNode? = when (request.targetCase) {
            InteractRequest.TargetCase.NODE_KEY -> findNode(tree, request.nodeKey)?.takeIf {
                !request.hasNodeCheck() || QueryMatcher.matches(listOf(it), request.nodeCheck).isNotEmpty()
            }
            InteractRequest.TargetCase.QUERY    -> findNodeByQuery(tree, request.query)
            else -> null
        }

        while (System.currentTimeMillis() < deadline) {
            // Where a window transition is taking the target, accessibility cannot tell yet.
            bridge.awaitWindowTransitions()
            val walkStartedAt = SystemClock.uptimeMillis()
            cache.invalidate()
            val tree = cache.get()
            val node = target(tree)

            // A key holds the node's tree path: once rows above it come or go, it names
            // nothing, or another node. Waiting on it would wait for the old layout, so the
            // caller resolves its locator again. A walk an event interrupted can miss nodes:
            // read once more first.
            if (node == null && request.targetCase == InteractRequest.TargetCase.NODE_KEY) {
                if (lastUiEventAt >= walkStartedAt && !reread) {
                    reread = true
                    settle(deadline)
                    continue
                }
                return Resolved.Gone
            }

            if (node != null &&
                node.visible &&
                (Controls.controlOf(tree.nodesList, node).enabled ||
                    request.actionCase == InteractRequest.ActionCase.REVEAL) &&
                (!needsEditable || node.editable) &&
                (!request.isInput() || bridge.acceptsInput(node.nodeKey))
            ) {
                if ((request.scrollIntoView || request.isInput()) && !edgeScrolled) {
                    edgeScrolled = true
                    val container = ScrollTargets.containerFor(tree.nodesList, node)
                    val edge = container?.let { ScrollTargets.clippedEdge(node, it) } ?: 0
                    if (container != null && edge != 0 && gestures.showOnScreen(node.nodeKey)) {
                        scrolled = true
                        settle(deadline)
                        continue
                    }
                }
                if (bridge.movedSinceWalk(node)) {
                    onUiActivity()
                    continue
                }
                val now = SystemClock.uptimeMillis()
                val stableFor = if (scrolled) SCROLL_STABLE_MS else STABLE_MS
                if (!scrolled && !dragged && now - lastUiEventAt >= STABLE_MS) return Resolved.Found(node, tree)
                if (node.bounds != stableBounds) {
                    stableBounds = node.bounds
                    stableSince = now
                } else if (now - stableSince >= stableFor) {
                    return Resolved.Found(node, tree)
                }
                withTimeoutOrNull(stableFor) { eventSignal.first() }
                continue
            }

            // Auto-scroll: if the node is missing or not visible yet, scroll its container
            // (see ScrollTargets). Grace period of 200ms avoids a premature scroll on
            // elements that are mid-animation or just about to appear.
            if (request.scrollIntoView &&
                !exhausted &&
                (node == null || !node.visible) &&
                System.currentTimeMillis() - startedAt > 200
            ) {
                val container = ScrollTargets.containerFor(tree.nodesList, node)
                if (container != null && lastUiEventAt >= walkStartedAt && !reread) {
                    reread = true
                    settle(deadline)
                    continue
                }
                if (container != null) {
                    reread = false
                    // A target the app already laid out, off screen: the app brings it into view
                    // itself - at once for a View - and never past the end of the list. A drag that
                    // far could pull the list past its end, and while the stretch springs back the
                    // list takes the next touch to stop it, so the tap would be lost.
                    // It lands against the edge it came in from, so it is then moved a quarter in,
                    // to show what surrounds it too (ScrollTargets.distanceToPlace).
                    val horizontal = ScrollTargets.scrollsSideways(container)
                    val toShow = node?.takeIf { shown.add(it.nodeKey) }?.let { ScrollTargets.distanceToShow(it, container, horizontal) }
                    if (toShow != null && gestures.showOnScreen(node!!.nodeKey)) {
                        scrolled = true
                        settle(deadline)
                        cache.invalidate()
                        val shownTree = cache.get()
                        target(shownTree)?.let { shownNode ->
                            val place = ScrollTargets.distanceToPlace(shownTree.nodesList, shownNode, container, horizontal, toShow > 0)
                            if (kotlin.math.abs(place) >= 1f) dragBy(shownTree, container, place, deadline)
                        }
                        continue
                    }
                    val drag = if (container.nodeKey in pageOnly) Drag.NoLane
                               else dragToward(container, forward, deadline, Int.MAX_VALUE, ::target)
                    if (drag == Drag.Found || drag == Drag.Moved) {
                        dragged = true
                        continue
                    }
                    pageOnly += container.nodeKey
                    val moved = gestures.scroll(container, forward)
                    // A whole stroke and the page action both moved nothing: this end is reached.
                    if (drag == Drag.Stuck && !moved) {
                        if (forward) forward = false else exhausted = true
                        pageOnly -= container.nodeKey
                        continue
                    }
                    if (!moved && atEnd) {
                        atEnd = false
                        if (forward) forward = false else exhausted = true
                        continue
                    }
                    atEnd = !moved
                    if (moved) scrolled = true
                    settle(deadline)
                    continue  // cache.invalidate() at top of loop handles the fresh fetch
                }
            }

            val remaining = deadline - System.currentTimeMillis()
            if (remaining <= 0) break
            withTimeoutOrNull(minOf(remaining, 50L)) { eventSignal.first() }
        }
        return null
    }

    /** Waits until no UI event arrived for 150ms (at most 1s, and not past [deadline]), e.g. after a scroll. */
    private suspend fun settle(deadline: Long) {
        val until = minOf(deadline, System.currentTimeMillis() + 1_000L)
        while (System.currentTimeMillis() < until) {
            withTimeoutOrNull(minOf(150L, until - System.currentTimeMillis()).coerceAtLeast(1L)) {
                eventSignal.first()
            } ?: return
        }
    }

    /**
     * Waits until the UI has been quiet for [wait.quietWindowMs] (default 150ms),
     * then checks any explicit post-conditions. Returns null on success or an
     * error string if a post-condition times out.
     *
     * Quiet-window timeout is intentionally non-fatal - if the UI keeps firing
     * events up to the deadline the action still succeeded; we just return.
     */
    private suspend fun waitForIdle(wait: InteractWaitOptions, deadline: Long): String? {
        val shouldWaitIdle  = !wait.hasWaitForIdle() || wait.waitForIdle   // default true
        val quietWindowMs   = if (wait.quietWindowMs > 0) wait.quietWindowMs.toLong() else 50L

        if (shouldWaitIdle) {
            val idleWaitId = if (Diagnostics.enabled) Diagnostics.nextWaitId() else ""
            val idleT0     = if (Diagnostics.enabled) Diagnostics.monoNs() else 0L
            if (Diagnostics.enabled) {
                Diagnostics.emitWaitStarted(idleWaitId, "idle", "", quietWindowMs.toInt())
            }
            // Collect events; exit as soon as the gap between events reaches quietWindowMs.
            outer@ while (System.currentTimeMillis() < deadline) {
                val remaining = deadline - System.currentTimeMillis()
                if (remaining <= 0) break
                val fired = withTimeoutOrNull(minOf(remaining, quietWindowMs)) { eventSignal.first() }
                if (fired == null) break@outer   // no event during the window - UI is quiet
            }
            if (Diagnostics.enabled) {
                Diagnostics.emitWaitResolved(idleWaitId, true, "matched", Diagnostics.monoNs() - idleT0)
            }
        }

        // Explicit post-conditions (optional; usually omitted for simple taps).
        for (condition in wait.conditionsList) {
            val err = awaitInteractCondition(condition, deadline) ?: continue
            return err
        }

        return null
    }

    private suspend fun awaitInteractCondition(
        condition: InteractWaitCondition,
        deadline: Long,
    ): String? {
        val waitId = if (Diagnostics.enabled) Diagnostics.nextWaitId() else ""
        val t0Ns   = if (Diagnostics.enabled) Diagnostics.monoNs() else 0L

        fun finish(success: Boolean, reason: String) {
            if (Diagnostics.enabled) {
                Diagnostics.emitWaitResolved(waitId, success, reason, Diagnostics.monoNs() - t0Ns)
            }
        }

        return when (condition.kindCase) {
            InteractWaitCondition.KindCase.NODE_VISIBLE -> {
                if (Diagnostics.enabled) {
                    Diagnostics.emitWaitStarted(waitId, "post_condition_visible", describeQuery(condition.nodeVisible))
                }
                while (System.currentTimeMillis() < deadline) {
                    cache.invalidate()
                    val node = findNodeByQuery(cache.get(), condition.nodeVisible)
                    if (node != null && node.visible) { finish(true, "matched"); return null }
                    val remaining = deadline - System.currentTimeMillis()
                    if (remaining <= 0) break
                    withTimeoutOrNull(minOf(remaining, 50L)) { eventSignal.first() }
                }
                finish(false, "timeout")
                "Timed out waiting for node to become visible"
            }
            InteractWaitCondition.KindCase.NODE_HIDDEN -> {
                if (Diagnostics.enabled) {
                    Diagnostics.emitWaitStarted(waitId, "post_condition_hidden", describeQuery(condition.nodeHidden))
                }
                while (System.currentTimeMillis() < deadline) {
                    cache.invalidate()
                    val node = findNodeByQuery(cache.get(), condition.nodeHidden)
                    if (node == null || !node.visible) { finish(true, "matched"); return null }
                    val remaining = deadline - System.currentTimeMillis()
                    if (remaining <= 0) break
                    withTimeoutOrNull(minOf(remaining, 50L)) { eventSignal.first() }
                }
                finish(false, "timeout")
                "Timed out waiting for node to become hidden"
            }
            else -> null
        }
    }

    private fun describeQuery(q: QueryLocator): String = buildList {
        if (q.hasResourceId())  add("resourceId='${q.resourceId}'")
        if (q.hasText())        add("text='${q.text}'")
        if (q.hasContentDesc()) add("contentDesc='${q.contentDesc}'")
        if (q.hasClassName())   add("className='${q.className}'")
        if (q.hasIndex())       add("index=${q.index}")
    }.joinToString(", ")

    private fun findNodeByQuery(tree: AccessibilityTree, query: QueryLocator): AccessibilityNode? =
        QueryMatcher.find(tree.nodesList, query)

    private fun describeInteractTarget(request: InteractRequest): String = when (request.targetCase) {
        InteractRequest.TargetCase.NODE_KEY -> "node_key='${request.nodeKey}'"
        InteractRequest.TargetCase.QUERY    -> describeQuery(request.query)
        else -> "(no target)"
    }

    /**
     * Find a node by key. Resolution order:
     *  1. Synthetic @desc:<value> - match by contentDesc (set when client locator
     *     used getByContentDesc and the node wasn't in the snapshot at batch-build time).
     *  2. Synthetic @text:<value> - match by text, as QueryMatcher.hasText does
     *     (same situation for getByText).
     *  3. Exact nodeKey match.
     *  4. Resource ID match - the client passes the locator's resourceId (e.g.
     *     "spinner_login") when the node wasn't in the snapshot at batch-build
     *     time. Same rule as the client: exact, or suffix after "/".
     */
    private fun findNode(tree: com.tetrip.daemon.proto.AccessibilityTree, key: String) =
        when {
            key.startsWith("@desc:") -> {
                val desc = key.removePrefix("@desc:")
                tree.nodesList.find { it.contentDesc == desc }
            }
            key.startsWith("@text:") -> {
                val text = key.removePrefix("@text:")
                tree.nodesList.find { QueryMatcher.hasText(it, text) }
            }
            else ->
                tree.nodesList.find { it.nodeKey == key }
                    ?: tree.nodesList.find { it.resourceId == key || it.resourceId.endsWith("/$key") }
        }

    override fun streamDiagnostics(request: DiagnosticsRequest): Flow<DiagnosticEvent> =
        DiagnosticsStream.stream(request)

    override fun streamEvents(request: StreamRequest): Flow<UIEvent> = callbackFlow {
        val streamHandle = try {
            AccessibilityStream.attach(
                uiAuto,
                onInvalidate = { cache.invalidateAndDiff() },
                onPoll = {
                    val delta = cache.pollAndDiff()
                    if (delta.diffs.isNotEmpty()) eventSignal.tryEmit(Unit)
                    delta
                },
                emit = { event -> trySend(event) },
            )
        } catch (e: AccessibilityStream.AlreadyAttachedException) {
            // Distinct status so the client can tell "another client is connected" from a crash.
            throw StatusException(Status.FAILED_PRECONDITION.withDescription(e.message))
        }
        stream = streamHandle
        keepKeyboardHidden = request.keepKeyboardHidden
        applyKeyboardMode()

        val sendFailure: (AppFailure) -> Unit = { failure ->
            trySend(
                UIEvent.newBuilder()
                    .setType(UIEvent.Type.APP_FAILURE)
                    .setTimestamp(System.currentTimeMillis())
                    .setSourceId(failure.packageName)
                    .setText(failure.reason)
                    .setAppFailure(failure)
                    .build()
            )
        }
        onAppFailure = sendFailure

        awaitClose {
            if (stream === streamHandle) {
                stream = null
                applyKeyboardMode()
            }
            if (onAppFailure === sendFailure) onAppFailure = null
            streamHandle.close()
        }
    }
}

/** Touches (taps, long-presses, swipes) and clicks: actions that need the target's window to take input. */
private fun InteractRequest.isInput(): Boolean =
    actionCase == InteractRequest.ActionCase.TAP ||
    actionCase == InteractRequest.ActionCase.LONG_PRESS ||
    actionCase == InteractRequest.ActionCase.CLICK ||
    actionCase == InteractRequest.ActionCase.SCROLL_CONTENT ||
    actionCase == InteractRequest.ActionCase.SWIPE_FINGER ||
    actionCase == InteractRequest.ActionCase.DRAG_TO
