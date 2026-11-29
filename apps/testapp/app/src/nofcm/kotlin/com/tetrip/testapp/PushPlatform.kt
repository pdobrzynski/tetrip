package com.tetrip.testapp

import android.app.Service
import android.content.Intent
import android.os.IBinder

/** Built without FCM: push is unavailable. Build with `-Pfcm=true` for real push messages. */
object PushPlatform {
    const val available = false

    suspend fun token(): String = throw UnsupportedOperationException("built without FCM (-Pfcm=true)")
}

/** Declared in the manifest for FCM builds; nothing starts it here. */
class PushService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null
}
