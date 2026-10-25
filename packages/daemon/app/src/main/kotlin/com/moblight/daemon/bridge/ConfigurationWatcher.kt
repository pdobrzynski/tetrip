package com.moblight.daemon.bridge

import android.content.ComponentCallbacks
import android.content.Context
import android.content.res.Configuration
import android.hardware.display.DisplayManager
import android.os.Handler
import android.os.Looper
import android.view.Display
import com.moblight.daemon.proto.ConfigurationQuery
import kotlin.math.abs
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Device configuration as this process receives it - at the same time as every
 * app does. A change made through `settings` or `cmd uimode` has taken effect
 * once it arrives here.
 */
class ConfigurationWatcher(private val context: Context) {

    private val displays = context.getSystemService(DisplayManager::class.java)

    /** Resolves true once the configuration matches every field set in [query], false after [timeoutMs]. */
    suspend fun await(query: ConfigurationQuery, timeoutMs: Long): Boolean =
        withTimeoutOrNull(timeoutMs) { changes().first { matches(query) } } != null

    /** Emits now and on every configuration or display change. */
    private fun changes() = callbackFlow {
        val callbacks = object : ComponentCallbacks {
            override fun onConfigurationChanged(newConfig: Configuration) { trySend(Unit) }
            @Deprecated("Deprecated in Java")
            override fun onLowMemory() {}
        }
        val displayListener = object : DisplayManager.DisplayListener {
            override fun onDisplayChanged(displayId: Int) { trySend(Unit) }
            override fun onDisplayAdded(displayId: Int) {}
            override fun onDisplayRemoved(displayId: Int) {}
        }
        context.registerComponentCallbacks(callbacks)
        displays.registerDisplayListener(displayListener, Handler(Looper.getMainLooper()))
        trySend(Unit)
        awaitClose {
            context.unregisterComponentCallbacks(callbacks)
            displays.unregisterDisplayListener(displayListener)
        }
    }

    private fun matches(query: ConfigurationQuery): Boolean {
        val config = context.resources.configuration
        if (query.hasFontScale() && abs(config.fontScale - query.fontScale) > 0.001f) return false
        if (query.hasNight()) {
            val night = config.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
            if (night != query.night) return false
        }
        if (query.hasRotation() && displays.getDisplay(Display.DEFAULT_DISPLAY)?.rotation != query.rotation) return false
        return true
    }
}
