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

class DeviceServiceImpl(
    private val uiAuto: UiAutomation
) : DeviceServiceGrpcKt.DeviceServiceCoroutineImplBase() {

    private val gestures     = GestureExecutor(uiAuto)
    private val bridge       = UiAutomationBridge(uiAuto)
    private val cache        = TreeCache(bridge)
    private val capture      = ScreenCapture(uiAuto)
    // Signals executeWait to re-check immediately instead of sleeping through its poll interval.
    private val eventSignal  = MutableSharedFlow<Unit>(extraBufferCapacity = 64)

    override suspend fun tap(request: TapRequest): ActionResult {
        val ok = gestures.tap(request.x, request.y)
        return ActionResult.newBuilder().setSuccess(ok).build()
    }

    override suspend fun type(request: TypeRequest): ActionResult {
        val ok = gestures.type(request.text)
        return ActionResult.newBuilder().setSuccess(ok).build()
    }

    override suspend fun typeIntoNth(request: TypeIntoNthRequest): ActionResult {
        val ok = gestures.typeIntoNth(request.index, request.text)
        return ActionResult.newBuilder().setSuccess(ok).build()
    }

    override suspend fun longPress(request: TapRequest): ActionResult {
        val ok = gestures.longPress(request.x, request.y)
        return ActionResult.newBuilder().setSuccess(ok).build()
    }

    override suspend fun goBack(request: Empty): ActionResult {
        val ok = gestures.goBack()
        return ActionResult.newBuilder().setSuccess(ok).build()
    }

    override suspend fun hideKeyboard(request: Empty): ActionResult {
        val ok = gestures.hideKeyboard()
        return ActionResult.newBuilder().setSuccess(ok).build()
    }

    override suspend fun scroll(request: ScrollRequest): ActionResult {
        val ok = gestures.scroll(request.nodeKey, request.forward)
        return ActionResult.newBuilder().setSuccess(ok).build()
    }

    override suspend fun pressKey(request: PressKeyRequest): ActionResult {
        val ok = gestures.pressKey(request.key)
        return ActionResult.newBuilder()
            .setSuccess(ok)
            .apply { if (!ok) setError("Unknown key name: '${request.key}'") }
            .build()
    }

    override suspend fun clearText(request: ClearTextRequest): ActionResult {
        val ok = gestures.clearText(request.index)
        return ActionResult.newBuilder()
            .setSuccess(ok)
            .apply { if (!ok) setError("No editable field at index ${request.index}") }
            .build()
    }


    override suspend fun swipe(request: SwipeRequest): ActionResult {
        val ok = gestures.swipe(request.x1, request.y1, request.x2, request.y2, request.ms)
        return ActionResult.newBuilder().setSuccess(ok).build()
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
        AccessibilityStream.attach(
            uiAuto,
            onInvalidate = {
                eventSignal.tryEmit(Unit)
                cache.invalidateAndDiff()
            },
            emit = { event -> trySend(event) },
        )

        // Watchdog: catches tree changes that Android never reports via accessibility
        // events — network-driven UI updates, Compose AnimatedVisibility, data binding,
        // etc. Diffs the live tree every 200 ms and emits a synthetic event when
        // something changed. From the client's perspective this is indistinguishable
        // from a real event, so waitUntil/waitForActionable resolve immediately rather
        // than waiting for the 500 ms client-side polling fallback.
        val watchdog = launch {
            while (isActive) {
                delay(200)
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

        awaitClose { watchdog.cancel() }
    }
}
