package com.moblight.daemon.server

import android.app.UiAutomation
import io.grpc.Server
import io.grpc.okhttp.OkHttpServerBuilder
import io.grpc.InsecureServerCredentials
import java.net.InetAddress
import java.net.InetSocketAddress

class GrpcServer(private val uiAuto: UiAutomation, private val daemonVersion: String) {
    private lateinit var server: Server

    fun start(port: Int) {
        // Bind to loopback only - adb-forward already routes through the device's
        // localhost. Listening on 0.0.0.0 would expose the daemon to anything on
        // the same Wi-Fi.
        val bindAddress = InetSocketAddress(InetAddress.getLoopbackAddress(), port)
        server = OkHttpServerBuilder
            .forPort(bindAddress, InsecureServerCredentials.create())
            .addService(DeviceServiceImpl(uiAuto, daemonVersion))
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
