package com.tetrip.testapp

import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** Firebase Cloud Messaging (built with `-Pfcm=true`). */
object PushPlatform {
    const val available = true

    suspend fun token(): String = suspendCancellableCoroutine { cont ->
        FirebaseMessaging.getInstance().token
            .addOnSuccessListener { cont.resume(it) }
            .addOnFailureListener { cont.resumeWithException(it) }
    }
}

/**
 * - Data messages (`data` only) show the in-app banner.
 * - Notification messages are shown by the system while the app is in the
 *   background; in the foreground they arrive here and the app posts them itself.
 *   Either way a tap opens the `deeplink` from the message's data.
 */
class PushService : FirebaseMessagingService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNewToken(token: String) {
        scope.launch { Push.tokenRefreshed(token) }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val data = message.data
        val notification = message.notification
        if (notification != null) {
            Notifications.post(this, notification.title ?: "", notification.body ?: "",
                               channel = notification.channelId ?: Notifications.ORDERS,
                               deeplink = data["deeplink"])
        } else {
            PushInbox.message = listOfNotNull(data["title"], data["text"]).joinToString(": ").ifEmpty { data.toString() }
        }
    }
}
