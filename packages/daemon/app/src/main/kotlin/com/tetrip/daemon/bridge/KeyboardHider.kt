package com.tetrip.daemon.bridge

import android.accessibilityservice.AccessibilityService
import android.app.UiAutomation
import android.os.ParcelFileDescriptor
import android.util.Log
import android.view.accessibility.AccessibilityEvent

/**
 * Keeps the soft keyboard from showing while a test session asks for it. Text
 * still reaches fields (the daemon sets it directly, keys are injected), but
 * nothing slides in and moves the screen. The keyboard selection is left alone.
 *
 * Only an accessibility service can do this (SoftKeyboardController), so the
 * daemon enables this one on start ([enable]). It runs in the daemon's process:
 * when that dies, the service reconnects in a fresh process with [keepHidden]
 * false and shows the keyboard again, and a force-stop (`tetrip disconnect`)
 * makes the system disable it.
 */
class KeyboardHider : AccessibilityService() {

    override fun onServiceConnected() {
        instance = this
        apply()
    }

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        if (instance === this) instance = null
        return super.onUnbind(intent)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}

    private fun apply() {
        softKeyboardController.setShowMode(if (keepHidden) SHOW_MODE_HIDDEN else SHOW_MODE_AUTO)
    }

    companion object {
        private const val SETTING = "enabled_accessibility_services"

        @Volatile private var instance: KeyboardHider? = null
        @Volatile private var keepHidden = false

        /** Keeps the keyboard hidden or lets it show again; applied as soon as the service is connected. */
        fun keepHidden(hidden: Boolean) {
            keepHidden = hidden
            instance?.apply()
        }

        /** True while the service is connected and keeps the keyboard hidden. */
        fun isHiding(): Boolean =
            instance?.softKeyboardController?.showMode == SHOW_MODE_HIDDEN

        /** Adds this service to the enabled accessibility services, keeping the ones already there. */
        fun enable(uiAuto: UiAutomation, packageName: String) {
            val self = "$packageName/${KeyboardHider::class.java.name}"
            val current = shell(uiAuto, "settings get secure $SETTING").trim()
            val services = current.split(':').filter { it.isNotEmpty() && it != "null" }
            if (self in services) return
            shell(uiAuto, "settings put secure $SETTING ${(services + self).joinToString(":")}")
            Log.i("tetrip", "enabled $self")
        }

        private fun shell(uiAuto: UiAutomation, command: String): String =
            ParcelFileDescriptor.AutoCloseInputStream(uiAuto.executeShellCommand(command))
                .use { it.readBytes().decodeToString() }
    }
}
