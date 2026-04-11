package com.moblight.daemon.server

import android.app.UiAutomation
import com.moblight.daemon.bridge.AccessibilityStream
import com.moblight.daemon.bridge.GestureExecutor
import com.moblight.daemon.bridge.TreeCache
import com.moblight.daemon.bridge.UiAutomationBridge
import com.moblight.daemon.capture.ScreenCapture
import com.moblight.daemon.proto.*
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow

class DeviceServiceImpl(
    private val uiAuto: UiAutomation
) : DeviceServiceGrpcKt.DeviceServiceCoroutineImplBase() {

    private val gestures = GestureExecutor(uiAuto)
    private val bridge   = UiAutomationBridge(uiAuto)
    private val cache    = TreeCache(bridge)
    private val capture  = ScreenCapture(uiAuto)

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


    override suspend fun swipe(request: SwipeRequest): ActionResult {
        val ok = gestures.swipe(request.x1, request.y1, request.x2, request.y2, request.ms)
        return ActionResult.newBuilder().setSuccess(ok).build()
    }

    override suspend fun screenshot(request: Empty): ScreenshotResult =
        capture.takeJpeg()

    override suspend fun getTree(request: Empty): AccessibilityTree =
        cache.get()

    override fun streamEvents(request: Empty): Flow<UIEvent> = callbackFlow {
        AccessibilityStream.attach(
            uiAuto,
            onInvalidate = { cache.invalidate() },
            emit = { event -> trySend(event) },
        )
        awaitClose { /* UiAutomation listener is GC'd when the flow is cancelled */ }
    }
}
