package com.moblight.daemon.server

import android.app.UiAutomation
import android.content.Context
import io.grpc.Server
import io.grpc.okhttp.OkHttpServerBuilder
import io.grpc.InsecureServerCredentials
import io.grpc.ServerInterceptors
import java.net.InetAddress
import java.net.InetSocketAddress

class GrpcServer(
    private val uiAuto: UiAutomation,
    private val context: Context,
    private val daemonVersion: String,
    private val token: String,
) {
    private lateinit var server: Server

    fun start(port: Int) {
        // Bind to loopback only - adb-forward already routes through the device's
        // localhost. Listening on 0.0.0.0 would expose the daemon to anything on
        // the same Wi-Fi. Other apps on the device share loopback, hence the token.
        // IPv4 explicitly: getLoopbackAddress() is ::1 on Android, and older adbd
        // (API 26-28) forwards only to 127.0.0.1.
        val bindAddress = InetSocketAddress(InetAddress.getByName("127.0.0.1"), port)
        server = OkHttpServerBuilder
            .forPort(bindAddress, InsecureServerCredentials.create())
            .addService(ServerInterceptors.intercept(DeviceServiceImpl(uiAuto, context, daemonVersion), AuthInterceptor(token)))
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
