package com.tetrip.testapp

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicInteger

/** The app's notifications: two channels, and a tap opens the notification's deep link. */
object Notifications {
    const val ORDERS = "orders"
    const val PROMOS = "promos"
    private val nextId = AtomicInteger(1)

    fun createChannels(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannels(listOf(
            NotificationChannel(ORDERS, "Orders", NotificationManager.IMPORTANCE_HIGH),
            NotificationChannel(PROMOS, "Promotions", NotificationManager.IMPORTANCE_LOW),
        ))
    }

    fun enabled(context: Context): Boolean = NotificationManagerCompat.from(context).areNotificationsEnabled()

    /** Posts a notification; returns false when the user has blocked notifications. */
    fun post(context: Context, title: String, text: String, channel: String = ORDERS, deeplink: String? = null): Boolean {
        createChannels(context)
        if (!enabled(context)) return false
        val open = if (deeplink != null) {
            Intent(Intent.ACTION_VIEW, Uri.parse(deeplink), context, MainActivity::class.java)
        } else {
            Intent(context, MainActivity::class.java)
        }
        val id = nextId.getAndIncrement()
        val notification = NotificationCompat.Builder(context, channel)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(title)
            .setContentText(text)
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(context, id, open, PendingIntent.FLAG_IMMUTABLE))
            .build()
        try {
            NotificationManagerCompat.from(context).notify(id, notification)
        } catch (e: SecurityException) {
            return false
        }
        return true
    }
}

/**
 * Push registration: asks for the notification permission, gets the push token
 * and sends it to the backend (`POST /push-token`), or logs it without one.
 * Builds without FCM (`-Pfcm=true`) report push as unavailable.
 */
object Push {
    const val LOG_TAG = "TetripPush"
    var state by mutableStateOf("off")

    suspend fun register() {
        if (!PushPlatform.available) {
            state = "unavailable in this build"
            return
        }
        state = "registering"
        state = try {
            val token = PushPlatform.token()
            Log.i(LOG_TAG, "FCM token: $token")
            if (Backend.enabled) Backend.api.registerPushToken(PushTokenRequest(token))
            "registered"
        } catch (e: Exception) {
            Log.w(LOG_TAG, "registration failed", e)
            "failed (${describeFailure(e)})"
        }
    }

    /** Sends a refreshed token to the backend once the user has turned push on. */
    suspend fun tokenRefreshed(token: String) {
        Log.i(LOG_TAG, "FCM token: $token")
        if (state == "registered" && Backend.enabled) {
            runCatching { Backend.api.registerPushToken(PushTokenRequest(token)) }
        }
    }
}

/** The latest data message, shown as a banner over every screen until tapped. */
object PushInbox {
    var message by mutableStateOf<String?>(null)
}

@Composable
fun PushBanner() {
    val message = PushInbox.message ?: return
    Text(message,
         color = MaterialTheme.colorScheme.onPrimaryContainer,
         modifier = Modifier.fillMaxWidth()
             .background(MaterialTheme.colorScheme.primaryContainer)
             .statusBarsPadding()
             .clickable { PushInbox.message = null }
             .padding(8.dp)
             .testTag("push_banner")
             .semantics { contentDescription = "Push message: $message" })
}

// ─── Screen: Notifications ───────────────────────────────────────────────────

@Composable
fun NotificationsScreen() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var allowed by remember { mutableStateOf(Notifications.enabled(context)) }
    var posted by remember { mutableStateOf("") }

    fun needsPermission() = Build.VERSION.SDK_INT >= 33 &&
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED

    var enablePushAfterPermission by remember { mutableStateOf(false) }
    val permissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        allowed = granted || Notifications.enabled(context)
        if (enablePushAfterPermission) {
            enablePushAfterPermission = false
            if (granted) scope.launch { Push.register() } else Push.state = "notifications blocked"
        }
    }

    Column(Modifier.fillMaxSize().padding(24.dp)) {
        Text("Notifications", fontWeight = FontWeight.Medium, fontSize = 20.sp,
             modifier = Modifier.testTag("screen_notifications")
                 .semantics { contentDescription = "Notifications screen" })
        Spacer(Modifier.height(24.dp))

        Text("Notifications: ${if (allowed) "allowed" else "blocked"}",
             modifier = Modifier.testTag("label_notifications_state"))
        Spacer(Modifier.height(8.dp))
        Button(onClick = {
                   if (Build.VERSION.SDK_INT >= 33) permissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
               },
               enabled = !allowed,
               modifier = Modifier.fillMaxWidth().testTag("btn_request_notifications")) {
            Text("Allow notifications")
        }
        Spacer(Modifier.height(8.dp))
        OutlinedButton(onClick = {
                           val ok = Notifications.post(context, "Order shipped", "Your order #3 is on its way",
                                                       deeplink = "tetrip://detail/3")
                           posted = if (ok) "posted" else "not posted (notifications blocked)"
                       },
                       modifier = Modifier.fillMaxWidth().testTag("btn_post_order")) {
            Text("Post order notification")
        }
        if (posted.isNotEmpty()) {
            Text("Notification $posted", modifier = Modifier.testTag("label_posted"))
        }

        Spacer(Modifier.height(24.dp))
        Text("Push: ${Push.state}", modifier = Modifier.testTag("label_push_state"))
        Spacer(Modifier.height(8.dp))
        Button(onClick = {
                   if (needsPermission()) {
                       enablePushAfterPermission = true
                       permissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                   } else {
                       scope.launch { Push.register() }
                   }
               },
               modifier = Modifier.fillMaxWidth().testTag("btn_enable_push")) {
            Text("Turn on push notifications")
        }
    }
}
