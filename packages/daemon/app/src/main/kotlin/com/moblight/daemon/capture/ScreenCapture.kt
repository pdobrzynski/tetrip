package com.moblight.daemon.capture

import android.app.UiAutomation
import android.graphics.Bitmap
import com.moblight.daemon.proto.ScreenshotResult
import com.google.protobuf.ByteString
import io.grpc.Status
import io.grpc.StatusException
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.delay

class ScreenCapture(private val uiAuto: UiAutomation) {

    /**
     * takeScreenshot() returns null for a moment during some transitions (e.g. the
     * soft keyboard animating away), so retry briefly before giving up.
     */
    suspend fun takeJpeg(quality: Int = 85): ScreenshotResult {
        var shot: Bitmap? = uiAuto.takeScreenshot()
        repeat(RETRIES) {
            if (shot != null) return@repeat
            delay(RETRY_DELAY_MS)
            shot = uiAuto.takeScreenshot()
        }
        val bitmap = shot ?: throw StatusException(
            Status.UNAVAILABLE.withDescription("The system returned no screenshot ${RETRIES + 1} times in a row")
        )

        // Read dimensions before recycle()
        val width = bitmap.width
        val height = bitmap.height

        val baos = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, quality, baos)
        bitmap.recycle()

        return ScreenshotResult.newBuilder()
            .setJpeg(ByteString.copyFrom(baos.toByteArray()))
            .setWidth(width)
            .setHeight(height)
            .build()
    }

    private companion object {
        const val RETRIES = 4
        const val RETRY_DELAY_MS = 100L
    }
}
