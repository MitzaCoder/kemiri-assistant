package dev.kemiri.assistant.phone

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationCompat
import dev.kemiri.assistant.app

/**
 * Android hands this service every notification the phone shows, once the
 * user gives Kemiri Assistant notification access. It passes what [shouldSend] keeps
 * to [PhoneNotifications], which sends it to the server; it does nothing
 * while "Send notifications" is off in Settings. Android may stop it and
 * not start it again; [PhoneNotifications.check] brings it back.
 */
class NotificationListener : NotificationListenerService() {
    private val labels = HashMap<String, String>()
    private val phone get() = app.phoneNotifications

    override fun onListenerConnected() {
        phone.refreshAccess()
        phone.listenerConnected()
        // What is on screen already; the server ignores what it has.
        phone.record(activeNotifications.orEmpty().mapNotNull(::eventOf))
    }

    override fun onListenerDisconnected() = phone.listenerDisconnected()

    // Android may unbind it without saying so first.
    override fun onDestroy() {
        super.onDestroy()
        phone.listenerDisconnected()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        eventOf(sbn)?.let { phone.record(listOf(it)) }
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification, rankingMap: RankingMap, reason: Int) {
        if (shouldSend(snapshotOf(sbn), packageName)) phone.record(listOf(Removed(sbn.key, System.currentTimeMillis(), removalOf(reason))))
    }

    private fun eventOf(sbn: StatusBarNotification): Posted? =
        runCatching { snapshotOf(sbn) }.getOrNull()?.takeIf { shouldSend(it, packageName) }?.toEvent()

    /** The app's name as the phone shows it; its package when it has none. */
    private fun labelOf(pkg: String) = labels.getOrPut(pkg) {
        runCatching { packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString() }.getOrDefault(pkg)
    }

    private fun snapshotOf(sbn: StatusBarNotification): Snapshot {
        val n = sbn.notification
        val extras = n.extras
        val style = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(n)
        // A message without a person is the user's own, e.g. a reply sent from the notification.
        val me = style?.user?.name?.toString()
        return Snapshot(
            key = sbn.key,
            packageName = sbn.packageName,
            app = labelOf(sbn.packageName),
            postedAt = sbn.postTime,
            category = n.category,
            channel = n.channelId,
            ongoing = sbn.isOngoing,
            groupSummary = n.flags and Notification.FLAG_GROUP_SUMMARY != 0,
            title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString(),
            text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString(),
            bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString(),
            conversation = style?.conversationTitle?.toString(),
            messages = style?.messages.orEmpty().map {
                Message(sender = it.person?.name?.toString() ?: me, text = it.text?.toString().orEmpty(), at = it.timestamp)
            },
        )
    }
}
