package com.deskway.host.control

import android.app.Notification
import android.app.RemoteInput
import android.content.Intent
import android.os.Bundle
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import com.deskway.host.bridge.NotificationEntry
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** The notifications on this phone, while the person allows notification access. */
class NotificationService : NotificationListenerService() {
    override fun onListenerConnected() {
        current.value = this
    }

    override fun onListenerDisconnected() {
        current.compareAndSet(this, null)
    }

    fun list(): List<NotificationEntry> = activeNotifications.orEmpty()
        .filter { it.packageName != packageName }
        .map { sbn ->
            val extras = sbn.notification.extras
            NotificationEntry(
                key = sbn.key,
                pkg = sbn.packageName,
                title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString(),
                text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString(),
                time = sbn.postTime,
                replyable = replyAction(sbn.notification) != null,
            )
        }

    /** Answers the notification under [key] through its reply action; false if it has none. */
    fun reply(key: String, text: String): Boolean {
        val sbn = shown(key) ?: return false
        val action = replyAction(sbn.notification) ?: return false
        val inputs = action.remoteInputs.filter { it.allowFreeFormInput }.toTypedArray()
        val intent = Intent()
        RemoteInput.addResultsToIntent(inputs, intent, Bundle().apply { inputs.forEach { putCharSequence(it.resultKey, text) } })
        return try {
            action.actionIntent.send(this, 0, intent)
            true
        } catch (_: android.app.PendingIntent.CanceledException) {
            false
        }
    }

    /** Clears the notification under [key]; false if it is gone or stays until its app takes it away. */
    fun dismiss(key: String): Boolean {
        if (shown(key)?.isClearable != true) return false
        cancelNotification(key)
        return true
    }

    private fun shown(key: String): StatusBarNotification? = activeNotifications.orEmpty().firstOrNull { it.key == key }

    private fun replyAction(notification: Notification): Notification.Action? =
        notification.actions?.firstOrNull { action -> action.remoteInputs?.any { it.allowFreeFormInput } == true }

    companion object {
        private val current = MutableStateFlow<NotificationService?>(null)

        /** The connected listener, while the person allows notification access. */
        val instance: StateFlow<NotificationService?> = current.asStateFlow()
    }
}
