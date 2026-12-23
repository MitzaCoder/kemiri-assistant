package dev.kemiri.assistant.phone

import android.app.Notification
import android.service.notification.NotificationListenerService
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * What the phone's notifications did, as the server stores them
 * (`NotificationEvent` in `web/src/lib/server/apps/notifications/store.ts`).
 */
@Serializable
sealed interface NotificationEvent {
    val key: String
}

@Serializable
data class Message(val sender: String? = null, val text: String, val at: Long)

@Serializable
@SerialName("posted")
data class Posted(
    override val key: String,
    @SerialName("package") val packageName: String,
    val app: String,
    val postedAt: Long,
    val category: String? = null,
    val channel: String? = null,
    val title: String? = null,
    val text: String? = null,
    val bigText: String? = null,
    val conversation: String? = null,
    val messages: List<Message>? = null,
) : NotificationEvent

@Serializable
@SerialName("removed")
data class Removed(override val key: String, val at: Long, val removal: String) : NotificationEvent

/** A notification as the listener saw it, without Android types, so what is sent can be tested. */
data class Snapshot(
    val key: String,
    val packageName: String,
    val app: String,
    val postedAt: Long,
    val category: String?,
    val channel: String?,
    val ongoing: Boolean,
    val groupSummary: Boolean,
    val title: String?,
    val text: String?,
    val bigText: String?,
    val conversation: String?,
    val messages: List<Message>,
)

/** Categories of what is going on rather than something someone said. */
private val SKIPPED_CATEGORIES = setOf(
    Notification.CATEGORY_TRANSPORT,
    Notification.CATEGORY_PROGRESS,
    Notification.CATEGORY_NAVIGATION,
    Notification.CATEGORY_SERVICE,
    Notification.CATEGORY_STOPWATCH,
    Notification.CATEGORY_LOCATION_SHARING,
    Notification.CATEGORY_SYSTEM,
)

/** Android itself and its status bar: "USB debugging connected", "Charging", screenshots. */
private val SKIPPED_PACKAGES = setOf("android", "com.android.systemui")

/**
 * Whether a notification goes to the server. Not the assistant's own or the
 * system's; not ongoing ones (media playing, navigation, downloads) or those
 * of their categories; not a group's summary ("5 new messages"), whose
 * messages come on their own.
 */
fun shouldSend(n: Snapshot, ownPackage: String): Boolean =
    n.packageName != ownPackage && n.packageName !in SKIPPED_PACKAGES && !n.ongoing && !n.groupSummary && n.category !in SKIPPED_CATEGORIES &&
        (n.messages.isNotEmpty() || !n.title.isNullOrBlank() || !n.text.isNullOrBlank() || !n.bigText.isNullOrBlank())

/** At most this much text per field, the server's limit. */
private const val MAX_TEXT = 20_000

private fun String?.bounded(max: Int = MAX_TEXT) = this?.takeIf { it.isNotBlank() }?.take(max)

fun Snapshot.toEvent() = Posted(
    key = key.take(500),
    packageName = packageName.take(200),
    app = app.take(200),
    postedAt = postedAt.coerceAtLeast(0),
    category = category.bounded(100),
    channel = channel.bounded(200),
    title = title.bounded(1000),
    text = text.bounded(),
    // Only when it says more than the collapsed text.
    bigText = bigText.bounded()?.takeIf { it != text },
    conversation = conversation.bounded(500),
    messages = messages.filter { it.text.isNotBlank() }.takeLast(200)
        .map { it.copy(sender = it.sender.bounded(500), text = it.text.take(MAX_TEXT), at = it.at.coerceAtLeast(0)) }
        .takeIf { it.isNotEmpty() },
)

/**
 * How a notification left, from the listener's reason code. Swiping away
 * a stack (a chat app's messages under one summary) cancels the summary,
 * and with it each notification in the stack.
 */
fun removalOf(reason: Int): String = when (reason) {
    NotificationListenerService.REASON_CLICK -> "opened"
    NotificationListenerService.REASON_CANCEL, NotificationListenerService.REASON_CANCEL_ALL,
    NotificationListenerService.REASON_GROUP_SUMMARY_CANCELED -> "dismissed"
    NotificationListenerService.REASON_APP_CANCEL, NotificationListenerService.REASON_APP_CANCEL_ALL,
    NotificationListenerService.REASON_TIMEOUT -> "app"
    else -> "other"
}
