package com.tetrip.testapp

import com.google.gson.JsonParseException
import com.google.gson.stream.MalformedJsonException
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Response
import retrofit2.HttpException
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Query
import java.io.IOException
import java.io.InterruptedIOException
import java.util.concurrent.TimeUnit

// ─── API ─────────────────────────────────────────────────────────────────────

data class LoginRequest(val email: String, val password: String)
data class LoginResponse(val token: String?)
data class Item(val id: Int, val title: String)
data class ItemsPage(val items: List<Item>?, val hasMore: Boolean)
data class PushTokenRequest(val token: String)

interface TetripApi {
    @POST("login") suspend fun login(@Body body: LoginRequest): LoginResponse
    @GET("items") suspend fun items(@Query("page") page: Int): ItemsPage
    @POST("push-token") suspend fun registerPushToken(@Body body: PushTokenRequest)
}

/**
 * The app's backend. Test builds get the base URL from the `baseUrl` launch
 * extra (see MainActivity); without one the app keeps its built-in demo data
 * and never touches the network.
 */
object Backend {
    @Volatile var baseUrl: String? = null
        set(value) {
            if (value != field) _api = null
            field = value
        }

    /**
     * Session token from the last successful login - or, in test builds, from the
     * `authToken` launch extra - sent by [AuthInterceptor].
     */
    @Volatile var token: String? = null

    private var _api: TetripApi? = null

    val enabled: Boolean get() = baseUrl != null

    val api: TetripApi
        get() = _api ?: create(baseUrl ?: error("Backend.baseUrl is not set")).also { _api = it }

    private fun create(baseUrl: String): TetripApi {
        val client = OkHttpClient.Builder()
            .addInterceptor(AuthInterceptor())
            .addInterceptor(RetryOnServerErrorInterceptor())
            .callTimeout(5, TimeUnit.SECONDS)
            .build()
        return Retrofit.Builder()
            .baseUrl(baseUrl.trimEnd('/') + "/")
            .client(client)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
            .create(TetripApi::class.java)
    }
}

/** Adds `Authorization: Bearer <token>` once the user has logged in. */
class AuthInterceptor : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val token = Backend.token ?: return chain.proceed(chain.request())
        return chain.proceed(chain.request().newBuilder().header("Authorization", "Bearer $token").build())
    }
}

/** Retries a GET once when the server answers 5xx. */
class RetryOnServerErrorInterceptor : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val response = chain.proceed(request)
        if (request.method != "GET" || response.code < 500) return response
        response.close()
        return chain.proceed(request)
    }
}

/** What the UI shows for a failed call. */
fun describeFailure(e: Throwable): String = when (e) {
    is HttpException -> when {
        e.code() == 401 -> "Invalid email or password"
        e.code() >= 500 -> "Server error, try again"
        else -> "Request failed (${e.code()})"
    }
    is MalformedJsonException, is JsonParseException, is IllegalStateException -> "Unexpected response"
    is InterruptedIOException -> "Request timed out"
    is IOException -> "No connection"
    else -> "Unexpected response"
}
