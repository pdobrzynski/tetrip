package com.moblight.daemon.server

import io.grpc.Attributes
import io.grpc.Metadata
import io.grpc.MethodDescriptor
import io.grpc.ServerCall
import io.grpc.ServerCallHandler
import io.grpc.Status
import java.io.InputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AuthInterceptorTest {

    private class FakeCall : ServerCall<String, String>() {
        var closedWith: Status? = null
        override fun request(numMessages: Int) {}
        override fun sendHeaders(headers: Metadata) {}
        override fun sendMessage(message: String) {}
        override fun close(status: Status, trailers: Metadata) { closedWith = status }
        override fun isCancelled() = false
        override fun getAttributes(): Attributes = Attributes.EMPTY
        override fun getMethodDescriptor(): MethodDescriptor<String, String> {
            val marshaller = object : MethodDescriptor.Marshaller<String> {
                override fun stream(value: String): InputStream = value.byteInputStream()
                override fun parse(stream: InputStream): String = stream.reader().readText()
            }
            return MethodDescriptor.newBuilder(marshaller, marshaller)
                .setType(MethodDescriptor.MethodType.UNARY)
                .setFullMethodName("moblight.DeviceService/Hello")
                .build()
        }
    }

    private fun call(token: String?): Pair<FakeCall, Boolean> {
        val call = FakeCall()
        var started = false
        val handler = ServerCallHandler<String, String> { _, _ ->
            started = true
            object : ServerCall.Listener<String>() {}
        }
        val headers = Metadata().apply { if (token != null) put(AuthInterceptor.TOKEN_KEY, token) }
        AuthInterceptor("secret").interceptCall(call, headers, handler)
        return call to started
    }

    @Test
    fun `a call with the session token reaches the service`() {
        val (call, started) = call("secret")
        assertTrue(started)
        assertNull(call.closedWith)
    }

    @Test
    fun `a call without a token is rejected as unauthenticated`() {
        val (call, started) = call(null)
        assertFalse(started)
        assertEquals(Status.Code.UNAUTHENTICATED, call.closedWith?.code)
    }

    @Test
    fun `a call with a wrong token is rejected as unauthenticated`() {
        val (call, started) = call("guess")
        assertFalse(started)
        assertEquals(Status.Code.UNAUTHENTICATED, call.closedWith?.code)
    }
}
