package com.moblight.daemon.server

import io.grpc.Metadata
import io.grpc.ServerCall
import io.grpc.ServerCallHandler
import io.grpc.ServerInterceptor
import io.grpc.Status
import java.security.MessageDigest

/**
 * Rejects every call that does not carry the session token the daemon was
 * started with. Loopback is shared by every app on the device that holds the
 * INTERNET permission, so binding to it alone does not keep them out.
 */
class AuthInterceptor(token: String) : ServerInterceptor {

    private val expected = token.toByteArray()

    override fun <ReqT, RespT> interceptCall(
        call: ServerCall<ReqT, RespT>,
        headers: Metadata,
        next: ServerCallHandler<ReqT, RespT>,
    ): ServerCall.Listener<ReqT> {
        val given = headers.get(TOKEN_KEY)?.toByteArray()
        if (given == null || !MessageDigest.isEqual(given, expected)) {
            call.close(Status.UNAUTHENTICATED.withDescription("missing or wrong session token"), Metadata())
            return object : ServerCall.Listener<ReqT>() {}
        }
        return next.startCall(call, headers)
    }

    companion object {
        val TOKEN_KEY: Metadata.Key<String> = Metadata.Key.of("x-moblight-token", Metadata.ASCII_STRING_MARSHALLER)
    }
}
