package com.moblight.daemon

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Instrumentation
import android.os.Bundle
import android.app.UiAutomation
import com.moblight.daemon.server.GrpcServer

class DaemonInstrumentation : Instrumentation() {

    override fun onCreate(args: Bundle) {
        super.onCreate(args)
        start() // must call start() to avoid blocking the test runner thread
    }

    override fun onStart() {
        val uiAuto = getUiAutomation()
        // Lets getWindows() report every interactive window (dialogs, popups, the
        // soft keyboard) - without it, it returns an empty list.
        uiAuto.serviceInfo = uiAuto.serviceInfo.apply {
            flags = flags or AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
        }
        val version = context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: ""
        val server = GrpcServer(uiAuto, version)
        server.start(port = 7777)
        // Block forever - the daemon stays alive for the whole test session
        Thread.currentThread().join()
    }
}
