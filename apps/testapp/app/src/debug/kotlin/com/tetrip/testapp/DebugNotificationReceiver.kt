package com.tetrip.testapp

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Debug builds only: lets tests post the app's own notifications.
 *
 *   adb shell am broadcast -p com.tetrip.testapp -a com.tetrip.testapp.debug.POST_NOTIFICATION \
 *     --es title "Order shipped" --es text "On its way" --es channel orders --es deeplink tetrip://detail/3
 */
class DebugNotificationReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val posted = Notifications.post(
            context,
            title = intent.getStringExtra("title") ?: "Test notification",
            text = intent.getStringExtra("text") ?: "",
            channel = intent.getStringExtra("channel") ?: Notifications.ORDERS,
            deeplink = intent.getStringExtra("deeplink"),
        )
        resultCode = if (posted) 1 else 0
        resultData = if (posted) "posted" else "notifications blocked"
    }
}
