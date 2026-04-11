package com.moblight.daemon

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
        val server = GrpcServer(uiAuto)
        server.start(port = 7777)
        // Block forever — the daemon stays alive for the whole test session
        Thread.currentThread().join()
    }
}
