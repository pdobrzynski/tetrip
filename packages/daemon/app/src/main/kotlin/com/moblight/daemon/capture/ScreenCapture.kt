package com.moblight.daemon.capture

import android.annotation.SuppressLint
import android.app.UiAutomation
import android.content.Context
import android.content.res.Resources
import android.graphics.Bitmap
import android.os.Build
import android.view.WindowInsets
import android.view.WindowManager
import com.moblight.daemon.proto.Rect
import com.moblight.daemon.proto.ScreenshotResult
import com.google.protobuf.ByteString
import io.grpc.Status
import io.grpc.StatusException
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.delay

class ScreenCapture(private val uiAuto: UiAutomation, private val context: Context) {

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
            .addAllSystemBars(systemBars(width, height))
            .build()
    }

    /** The status and navigation bars of a [width]×[height] screen, as strips along its edges. */
    private fun systemBars(width: Int, height: Int): List<Rect> {
        val (left, top, right, bottom) = barInsets()
        return listOfNotNull(
            rect(0, 0, width, top),
            rect(0, height - bottom, width, height),
            rect(0, 0, left, height),
            rect(width - right, 0, width, height),
        )
    }

    /** Left, top, right and bottom system bar insets in pixels. */
    @SuppressLint("DiscouragedApi", "InternalInsetResource")
    private fun barInsets(): List<Int> {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val insets = context.getSystemService(WindowManager::class.java).currentWindowMetrics.windowInsets
                .getInsetsIgnoringVisibility(WindowInsets.Type.systemBars())
            return listOf(insets.left, insets.top, insets.right, insets.bottom)
        }
        val res = Resources.getSystem()
        fun dimen(name: String) = res.getIdentifier(name, "dimen", "android").takeIf { it != 0 }
            ?.let { res.getDimensionPixelSize(it) } ?: 0
        return listOf(0, dimen("status_bar_height"), 0, dimen("navigation_bar_height"))
    }

    private fun rect(left: Int, top: Int, right: Int, bottom: Int): Rect? =
        if (right > left && bottom > top)
            Rect.newBuilder().setLeft(left).setTop(top).setRight(right).setBottom(bottom).build()
        else null

    private companion object {
        const val RETRIES = 4
        const val RETRY_DELAY_MS = 100L
    }
}
