package com.moblight.daemon.server

import android.app.UiAutomation
import com.moblight.daemon.bridge.AccessibilityStream
import com.moblight.daemon.bridge.GestureExecutor
import com.moblight.daemon.bridge.TreeCache
import com.moblight.daemon.bridge.UiAutomationBridge
import com.moblight.daemon.capture.ScreenCapture
import com.moblight.daemon.proto.*
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.atomic.AtomicBoolean

class DeviceServiceImpl(
    private val uiAuto: UiAutomation
) : DeviceServiceGrpcKt.DeviceServiceCoroutineImplBase() {

    private val gestures     = GestureExecutor(uiAuto)
    private val bridge       = UiAutomationBridge(uiAuto)
    private val cache        = TreeCache(bridge)
    private val capture      = ScreenCapture(uiAuto)
    // Signals executeWait to re-check immediately instead of sleeping through its poll interval.
    private val eventSignal  = MutableSharedFlow<Unit>(extraBufferCapacity = 64)

    private inline fun timed(block: () -> ActionResult.Builder): ActionResult {
        val t0 = System.currentTimeMillis()
        return block().setStartedAt(t0).setFinishedAt(System.currentTimeMillis()).build()
    }

    override suspend fun tap(request: TapRequest): ActionResult = timed {
        ActionResult.newBuilder().setSuccess(gestures.tap(request.x, request.y))
    }

    override suspend fun type(request: TypeRequest): ActionResult = timed {
        ActionResult.newBuilder().setSuccess(gestures.type(request.text))
    }

    override suspend fun typeIntoNth(request: TypeIntoNthRequest): ActionResult = timed {
        ActionResult.newBuilder().setSuccess(gestures.typeIntoNth(request.index, request.text))
    }

    override suspend fun longPress(request: TapRequest): ActionResult = timed {
        ActionResult.newBuilder().setSuccess(gestures.longPress(request.x, request.y))
    }

    override suspend fun goBack(request: Empty): ActionResult = timed {
        ActionResult.newBuilder().setSuccess(gestures.goBack())
    }

    override suspend fun hideKeyboard(request: Empty): ActionResult = timed {
        ActionResult.newBuilder().setSuccess(gestures.hideKeyboard())
    }

    override suspend fun scroll(request: ScrollRequest): ActionResult = timed {
        ActionResult.newBuilder().setSuccess(gestures.scroll(request.nodeKey, request.forward))
    }

    override suspend fun pressKey(request: PressKeyRequest): ActionResult = timed {
        val ok = gestures.pressKey(request.key)
        ActionResult.newBuilder().setSuccess(ok)
            .apply { if (!ok) setError("Unknown key name: '${request.key}'") }
    }

    override suspend fun clearText(request: ClearTextRequest): ActionResult = timed {
        val ok = gestures.clearText(request.index)
        ActionResult.newBuilder().setSuccess(ok)
            .apply { if (!ok) setError("No editable field at index ${request.index}") }
    }

    override suspend fun swipe(request: SwipeRequest): ActionResult = timed {
        ActionResult.newBuilder().setSuccess(gestures.swipe(request.x1, request.y1, request.x2, request.y2, request.ms))
    }

    override suspend fun screenshot(request: Empty): ScreenshotResult =
        capture.takeJpeg()

    override suspend fun getTree(request: Empty): AccessibilityTree =
        cache.get()

    override suspend fun batchActions(request: BatchRequest): BatchResult {
        val results = mutableListOf<ActionResult>()

        for ((index, action) in request.actionsList.withIndex()) {
            val result = when (action.kindCase) {
                BatchAction.KindCase.TAP          -> ActionResult.newBuilder()
                    .setSuccess(gestures.tap(action.tap.x, action.tap.y)).build()
                BatchAction.KindCase.LONG_PRESS   -> ActionResult.newBuilder()
                    .setSuccess(gestures.longPress(action.longPress.x, action.longPress.y)).build()
                BatchAction.KindCase.TYPE_TEXT    -> ActionResult.newBuilder()
                    .setSuccess(gestures.type(action.typeText.text)).build()
                BatchAction.KindCase.TYPE_NTH     -> ActionResult.newBuilder()
                    .setSuccess(gestures.typeIntoNth(action.typeNth.index, action.typeNth.text)).build()
                BatchAction.KindCase.SWIPE        -> action.swipe.let { s ->
                    ActionResult.newBuilder()
                        .setSuccess(gestures.swipe(s.x1, s.y1, s.x2, s.y2, s.ms)).build()
                }
                BatchAction.KindCase.GO_BACK      -> ActionResult.newBuilder()
                    .setSuccess(gestures.goBack()).build()
                BatchAction.KindCase.HIDE_KEYBOARD -> ActionResult.newBuilder()
                    .setSuccess(gestures.hideKeyboard()).build()
                BatchAction.KindCase.WAIT         -> executeWait(action.wait)
                BatchAction.KindCase.TAP_BY_KEY   -> executeTapByKey(action.tapByKey.nodeKey, longPress = false)
                BatchAction.KindCase.LONG_PRESS_BY_KEY -> executeTapByKey(action.longPressByKey.nodeKey, longPress = true)
                else -> ActionResult.newBuilder().setSuccess(false)
                    .setError("Unknown action kind").build()
            }

            results.add(result)

            if (!result.success) {
                return BatchResult.newBuilder()
                    .setSuccess(false)
                    .setFailedAt(index)
                    .setError(result.error)
                    .addAllResults(results)
                    .build()
            }
        }

        return BatchResult.newBuilder()
            .setSuccess(true)
            .setFailedAt(-1)
            .addAllResults(results)
            .build()
    }

    private suspend fun executeWait(wait: WaitCondition): ActionResult {
        val timeoutMs = if (wait.timeoutMs > 0) wait.timeoutMs.toLong() else 5_000L

        return when (wait.kind) {
            WaitCondition.Kind.DELAY -> {
                delay(wait.delayMs.toLong().coerceAtLeast(0))
                ActionResult.newBuilder().setSuccess(true).build()
            }
            WaitCondition.Kind.NODE_VISIBLE -> {
                val deadline = System.currentTimeMillis() + timeoutMs
                while (System.currentTimeMillis() < deadline) {
                    cache.invalidate()
                    val node = findNode(cache.get(), wait.nodeKey)
                    if (node != null && node.visible) {
                        return ActionResult.newBuilder().setSuccess(true).build()
                    }
                    // Wait for an accessibility event rather than sleeping a fixed interval.
                    // Falls back to 50ms if no event fires (safety net for missed events).
                    val remaining = deadline - System.currentTimeMillis()
                    if (remaining <= 0) break
                    withTimeoutOrNull(minOf(remaining, 50L)) { eventSignal.first() }
                }
                ActionResult.newBuilder().setSuccess(false)
                    .setError("Timed out after ${timeoutMs}ms waiting for node visible: ${wait.nodeKey}")
                    .build()
            }
            WaitCondition.Kind.NODE_HIDDEN -> {
                val deadline = System.currentTimeMillis() + timeoutMs
                while (System.currentTimeMillis() < deadline) {
                    cache.invalidate()
                    val node = findNode(cache.get(), wait.nodeKey)
                    if (node == null || !node.visible) {
                        return ActionResult.newBuilder().setSuccess(true).build()
                    }
                    val remaining = deadline - System.currentTimeMillis()
                    if (remaining <= 0) break
                    withTimeoutOrNull(minOf(remaining, 50L)) { eventSignal.first() }
                }
                ActionResult.newBuilder().setSuccess(false)
                    .setError("Timed out after ${timeoutMs}ms waiting for node hidden: ${wait.nodeKey}")
                    .build()
            }
            else -> ActionResult.newBuilder().setSuccess(false)
                .setError("Unknown wait kind: ${wait.kind}").build()
        }
    }

    /**
     * Invalidates the cache, walks the fresh tree, finds the node by key, and
     * taps (or long-presses) its current center. This is the late-binding
     * counterpart to BatchAction.tap — coordinates are resolved at execution
     * time so preceding actions (e.g. hideKeyboard) that shift the UI don't
     * leave the client aiming at a stale position.
     */
    private suspend fun executeTapByKey(nodeKey: String, longPress: Boolean): ActionResult {
        cache.invalidate()
        val node = findNode(cache.get(), nodeKey)
            ?: return ActionResult.newBuilder()
                .setSuccess(false)
                .setError("tapByKey: node not found — $nodeKey")
                .build()
        val cx = (node.bounds.left + node.bounds.right) / 2f
        val cy = (node.bounds.top  + node.bounds.bottom) / 2f
        val ok = if (longPress) gestures.longPress(cx, cy) else gestures.tap(cx, cy)
        return ActionResult.newBuilder().setSuccess(ok).build()
    }

    // ── Interact ──────────────────────────────────────────────────────────────────

    /**
     *
     * 1. Resolve — retries until the node is visible + enabled (+ editable for type/clear).
     * 2. Act     — performs tap / long-press / type / clear.
     * 3. Wait    — waits for the UI to go quiet (no accessibility events for quiet_window_ms),
     *              then checks any explicit post-conditions before returning.
     *
     * The caller passes no coordinates and does zero client-side polling.
     */
    override suspend fun interact(request: InteractRequest): InteractResult {
        val startedAt  = System.currentTimeMillis()
        val timeoutMs  = if (request.wait.timeoutMs > 0) request.wait.timeoutMs.toLong() else 5_000L
        val deadline   = startedAt + timeoutMs

        fun fail(msg: String) = InteractResult.newBuilder()
            .setSuccess(false)
            .setError(msg)
            .setStartedAt(startedAt)
            .setFinishedAt(System.currentTimeMillis())
            .build()

        // ── 1. Resolve ────────────────────────────────────────────────────────

        val needsEditable = request.actionCase == InteractRequest.ActionCase.TYPE_TEXT ||
                            request.actionCase == InteractRequest.ActionCase.CLEAR_TEXT

        val node = resolveForInteract(request, needsEditable, deadline)
            ?: return fail(
                "Timed out after ${timeoutMs}ms: element not found or not actionable — " +
                describeInteractTarget(request)
            )

        // ── 2. Act ────────────────────────────────────────────────────────────

        val cx = (node.bounds.left + node.bounds.right) / 2f
        val cy = (node.bounds.top  + node.bounds.bottom) / 2f

        val actionOk: Boolean = when (request.actionCase) {
            InteractRequest.ActionCase.TAP ->
                gestures.tap(cx, cy)

            InteractRequest.ActionCase.LONG_PRESS ->
                gestures.longPress(cx, cy)

            InteractRequest.ActionCase.TYPE_TEXT -> {
                // The cache is still valid from the resolve step (no invalidate between).
                val editables = cache.get().nodesList.filter { it.editable }
                val idx = editables.indexOf(node)
                if (idx == -1) return fail("Element is not editable — ${describeInteractTarget(request)}")
                gestures.typeIntoNth(idx, request.typeText)
            }

            InteractRequest.ActionCase.CLEAR_TEXT -> {
                val editables = cache.get().nodesList.filter { it.editable }
                val idx = editables.indexOf(node)
                if (idx == -1) return fail("Element is not editable — ${describeInteractTarget(request)}")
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

            else -> return fail("No action specified in InteractRequest")
        }

        if (!actionOk) return fail("Action ${request.actionCase} failed on ${describeInteractTarget(request)}")

        // ── 3. Wait ───────────────────────────────────────────────────────────

        val waitError = waitForIdle(request.wait, deadline)

        return InteractResult.newBuilder()
            .setSuccess(waitError == null)
            .apply { if (waitError != null) setError(waitError) }
            .setStartedAt(startedAt)
            .setFinishedAt(System.currentTimeMillis())
            .build()
    }

    /**
     * Retries until the node described by [request]'s target is visible, enabled,
     * (and editable if [needsEditable] is true), or [deadline] elapses.
     * Returns null on timeout.
     */
    private suspend fun resolveForInteract(
        request: InteractRequest,
        needsEditable: Boolean,
        deadline: Long,
    ): AccessibilityNode? {
        val startedAt = System.currentTimeMillis()

        while (System.currentTimeMillis() < deadline) {
            cache.invalidate()
            val tree = cache.get()

            val node = when (request.targetCase) {
                InteractRequest.TargetCase.NODE_KEY -> findNode(tree, request.nodeKey)
                InteractRequest.TargetCase.QUERY    -> findNodeByQuery(tree, request.query)
                else -> null
            }

            if (node != null &&
                node.visible &&
                node.enabled &&
                (!needsEditable || node.editable)
            ) return node

            // Auto-scroll: if the node exists but isn't visible yet, scroll the nearest
            // scrollable container forward. Grace period of 200ms avoids a premature scroll
            // on elements that are mid-animation or just about to appear.
            if (request.scrollIntoView &&
                (node == null || !node.visible) &&
                System.currentTimeMillis() - startedAt > 200
            ) {
                val scrollable = tree.nodesList.find { it.scrollable }
                if (scrollable != null) {
                    gestures.scroll(scrollable.resourceId.ifEmpty { scrollable.nodeKey }, forward = true)
                    withTimeoutOrNull(200L) { eventSignal.first() }
                    continue  // cache.invalidate() at top of loop handles the fresh fetch
                }
            }

            val remaining = deadline - System.currentTimeMillis()
            if (remaining <= 0) break
            withTimeoutOrNull(minOf(remaining, 50L)) { eventSignal.first() }
        }
        return null
    }

    /**
     * Waits until the UI has been quiet for [wait.quietWindowMs] (default 150ms),
     * then checks any explicit post-conditions. Returns null on success or an
     * error string if a post-condition times out.
     *
     * Quiet-window timeout is intentionally non-fatal — if the UI keeps firing
     * events up to the deadline the action still succeeded; we just return.
     */
    private suspend fun waitForIdle(wait: InteractWaitOptions, deadline: Long): String? {
        val shouldWaitIdle  = !wait.hasWaitForIdle() || wait.waitForIdle   // default true
        val quietWindowMs   = if (wait.quietWindowMs > 0) wait.quietWindowMs.toLong() else 150L

        if (shouldWaitIdle) {
            // Collect events; exit as soon as the gap between events reaches quietWindowMs.
            outer@ while (System.currentTimeMillis() < deadline) {
                val remaining = deadline - System.currentTimeMillis()
                if (remaining <= 0) break
                val fired = withTimeoutOrNull(minOf(remaining, quietWindowMs)) { eventSignal.first() }
                if (fired == null) break@outer   // no event during the window — UI is quiet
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
        return when (condition.kindCase) {
            InteractWaitCondition.KindCase.NODE_VISIBLE -> {
                while (System.currentTimeMillis() < deadline) {
                    cache.invalidate()
                    val node = findNodeByQuery(cache.get(), condition.nodeVisible)
                    if (node != null && node.visible) return null
                    val remaining = deadline - System.currentTimeMillis()
                    if (remaining <= 0) break
                    withTimeoutOrNull(minOf(remaining, 50L)) { eventSignal.first() }
                }
                "Timed out waiting for node to become visible"
            }
            InteractWaitCondition.KindCase.NODE_HIDDEN -> {
                while (System.currentTimeMillis() < deadline) {
                    cache.invalidate()
                    val node = findNodeByQuery(cache.get(), condition.nodeHidden)
                    if (node == null || !node.visible) return null
                    val remaining = deadline - System.currentTimeMillis()
                    if (remaining <= 0) break
                    withTimeoutOrNull(minOf(remaining, 50L)) { eventSignal.first() }
                }
                "Timed out waiting for node to become hidden"
            }
            else -> null
        }
    }

    /**
     * Matches a node against a [QueryLocator]. All present fields must match (AND semantics).
     * Matching rules mirror the TS client's LocatorQuery:
     *  - resource_id: suffix match on resource_id
     *  - text: exact match
     *  - content_desc: exact match
     *  - class_name: case-insensitive partial match
     */
    private fun findNodeByQuery(
        tree: AccessibilityTree,
        query: QueryLocator,
    ): AccessibilityNode? = tree.nodesList.find { node ->
        (!query.hasResourceId()  || node.resourceId.endsWith(query.resourceId))                    &&
        (!query.hasText()        || node.text == query.text)                                       &&
        (!query.hasContentDesc() || node.contentDesc == query.contentDesc)                         &&
        (!query.hasClassName()   || node.className.lowercase().contains(query.className.lowercase())) &&
        (!query.hasName()        || node.text == query.name || node.contentDesc == query.name)     &&
        (!query.hasRole()        || matchesRole(node, query.role))
    }

    private fun matchesRole(node: AccessibilityNode, role: String): Boolean {
        val r = role.lowercase()
        return node.className.lowercase().contains(r) || node.roleDescription.lowercase() == r
    }

    private fun describeInteractTarget(request: InteractRequest): String = when (request.targetCase) {
        InteractRequest.TargetCase.NODE_KEY -> "node_key='${request.nodeKey}'"
        InteractRequest.TargetCase.QUERY    -> request.query.let { q ->
            buildList {
                if (q.hasResourceId())  add("resourceId='${q.resourceId}'")
                if (q.hasText())        add("text='${q.text}'")
                if (q.hasContentDesc()) add("contentDesc='${q.contentDesc}'")
                if (q.hasClassName())   add("className='${q.className}'")
            }.joinToString(", ")
        }
        else -> "(no target)"
    }

    /**
     * Find a node by key. Resolution order:
     *  1. Synthetic @desc:<value> — match by contentDesc (set when client locator
     *     used getByDescription and the node wasn't in the snapshot at batch-build time).
     *  2. Synthetic @text:<value> — match by text (same situation for getByText).
     *  3. Exact nodeKey match.
     *  4. Suffix nodeKey match — lets the client pass a short resourceId like
     *     "spinner_login" that maps to "com.example:id/spinner_login".
     */
    private fun findNode(tree: com.moblight.daemon.proto.AccessibilityTree, key: String) =
        when {
            key.startsWith("@desc:") -> {
                val desc = key.removePrefix("@desc:")
                tree.nodesList.find { it.contentDesc == desc }
            }
            key.startsWith("@text:") -> {
                val text = key.removePrefix("@text:")
                tree.nodesList.find { it.text == text }
            }
            else ->
                tree.nodesList.find { it.nodeKey == key }
                    ?: tree.nodesList.find { it.nodeKey.endsWith("/$key") }
        }

    override fun streamEvents(request: Empty): Flow<UIEvent> = callbackFlow {
        // Skip the watchdog walk on idle UIs: only re-diff when an accessibility event
        // has fired since the last walk. Avoids ~5 Hz tree walks forever on quiet screens.
        //val eventSinceLastWalk = AtomicBoolean(false)

        val streamHandle = AccessibilityStream.attach(
            uiAuto,
            onInvalidate = {
                //eventSinceLastWalk.set(true)
                eventSignal.tryEmit(Unit)
                cache.invalidateAndDiff()
            },
            emit = { event -> trySend(event) },
        )

        // Watchdog: catches tree changes that the cache walk on accessibility events
        // missed (rare edge cases like fast-firing event bursts). Diffs the live tree
        // every 200 ms only when a real event fired since the last walk; emits a
        // synthetic event when something changed.
        val watchdog = launch {
            while (isActive) {
                delay(200)
                //if (!eventSinceLastWalk.getAndSet(false)) continue
                val diffs = cache.invalidateAndDiff()
                if (diffs.isNotEmpty()) {
                    eventSignal.tryEmit(Unit)   // wake any in-flight executeWait
                    val type = diffs.map { it.kind }.toSet().let { kinds ->
                        when {
                            com.moblight.daemon.proto.NodeDiff.Kind.REMOVED in kinds -> UIEvent.Type.NODE_DISAPPEARED
                            com.moblight.daemon.proto.NodeDiff.Kind.ADDED   in kinds -> UIEvent.Type.NODE_APPEARED
                            else -> UIEvent.Type.NODE_APPEARED
                        }
                    }
                    trySend(
                        UIEvent.newBuilder()
                            .setType(type)
                            .setTimestamp(System.currentTimeMillis())
                            .addAllDiffs(diffs)
                            .build()
                    )
                }
            }
        }

        awaitClose {
            watchdog.cancel()
            streamHandle.close()
        }
    }
}
