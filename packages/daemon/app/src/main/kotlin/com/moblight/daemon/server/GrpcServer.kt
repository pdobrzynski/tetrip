package com.moblight.daemon.server

import android.app.UiAutomation
import io.grpc.Server
import io.grpc.okhttp.OkHttpServerBuilder
import io.grpc.InsecureServerCredentials

class GrpcServer(private val uiAuto: UiAutomation) {
    private lateinit var server: Server

    fun start(port: Int) {
        server = OkHttpServerBuilder
            .forPort(port, InsecureServerCredentials.create())
            .addService(DeviceServiceImpl(uiAuto))
            .build()
            .start()

        Runtime.getRuntime().addShutdownHook(Thread {
            server.shutdown()
        })
    }

    fun stop() {
        if (::server.isInitialized) server.shutdown()
    }
}
