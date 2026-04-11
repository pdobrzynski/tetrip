package com.moblight.daemon.capture

import android.app.UiAutomation
import android.graphics.Bitmap
import com.moblight.daemon.proto.ScreenshotResult
import com.google.protobuf.ByteString
import java.io.ByteArrayOutputStream

class ScreenCapture(private val uiAuto: UiAutomation) {

    fun takeJpeg(quality: Int = 85): ScreenshotResult {
        val bitmap: Bitmap = uiAuto.takeScreenshot()
            ?: throw RuntimeException("takeScreenshot() returned null")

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
}
