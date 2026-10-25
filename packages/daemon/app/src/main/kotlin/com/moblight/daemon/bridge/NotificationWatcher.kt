package com.moblight.daemon.bridge

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Counts notification changes - posted, updated or removed, by any app - as the
 * system reports them to a notification listener. The daemon grants itself the
 * listener access on start (see DaemonInstrumentation).
 */
class NotificationWatcher : NotificationListenerService() {

    override fun onListenerConnected() { connected.value = true }
    override fun onListenerDisconnected() { connected.value = false }
    override fun onNotificationPosted(sbn: StatusBarNotification?) { changes.update { it + 1 } }
    override fun onNotificationRemoved(sbn: StatusBarNotification?) { changes.update { it + 1 } }

    companion object {
        private val connected = MutableStateFlow(false)
        private val changes = MutableStateFlow(0)

        /**
         * The change count once it exceeds [after], or the current count when
         * [after] is negative; null after [timeoutMs], or when the system never
         * connected the listener within it.
         */
        suspend fun await(after: Int, timeoutMs: Long): Int? = withTimeoutOrNull(timeoutMs) {
            connected.first { it }
            if (after < 0) changes.value else changes.first { it > after }
        }
    }
}
