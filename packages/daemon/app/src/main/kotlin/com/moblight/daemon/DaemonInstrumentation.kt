package com.moblight.daemon

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Instrumentation
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.util.Log
import android.app.UiAutomation
import com.moblight.daemon.bridge.NotificationWatcher
import com.moblight.daemon.server.GrpcServer

class DaemonInstrumentation : Instrumentation() {

    private var token: String? = null

    override fun onCreate(args: Bundle) {
        super.onCreate(args)
        // Set by `moblight connect` (`am instrument -e moblightToken <t>`).
        token = args.getString("moblightToken")?.takeIf { it.isNotEmpty() }
        if (token == null) {
            Log.e("moblight", "No session token - start the daemon with `moblight connect`.")
            finish(1, Bundle())
            return
        }
        start() // must call start() to avoid blocking the test runner thread
    }

    override fun onStart() {
        val uiAuto = getUiAutomation()
        // Lets getWindows() report every interactive window (dialogs, popups, the
        // soft keyboard) - without it, it returns an empty list.
        uiAuto.serviceInfo = uiAuto.serviceInfo.apply {
            flags = flags or AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
        }
        // The system binds the notification listener once it is allowed; `moblight disconnect` revokes it.
        ParcelFileDescriptor.AutoCloseInputStream(
            uiAuto.executeShellCommand("cmd notification allow_listener ${context.packageName}/${NotificationWatcher::class.java.name}")
        ).use { it.readBytes() }
        val version = context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: ""
        val server = GrpcServer(uiAuto, targetContext.applicationContext, version, token!!)
        server.start(port = 7777)
        // Block forever - the daemon stays alive for the whole test session
        Thread.currentThread().join()
    }
}
