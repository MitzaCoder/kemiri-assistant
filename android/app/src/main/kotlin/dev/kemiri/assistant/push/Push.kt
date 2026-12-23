package dev.kemiri.assistant.push

import androidx.compose.runtime.snapshotFlow
import dev.kemiri.assistant.data.SignIn
import org.unifiedpush.android.connector.UnifiedPush
import org.unifiedpush.android.connector.data.PushEndpoint
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import dev.kemiri.assistant.data.DEFAULT_ASSISTANT_NAME
import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.content.pm.PackageManager
import android.os.Build
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import androidx.core.content.ContextCompat
import dev.kemiri.assistant.MainActivity
import dev.kemiri.assistant.R
import dev.kemiri.assistant.app
import dev.kemiri.assistant.data.AssistantApi
import dev.kemiri.assistant.data.Settings
import dev.kemiri.assistant.offline.Outcome
import dev.kemiri.assistant.offline.ReminderAction
import dev.kemiri.assistant.offline.ReminderChange
import dev.kemiri.assistant.offline.SendMessage
import dev.kemiri.assistant.offline.changeId
import dev.kemiri.assistant.offline.snoozeTime
import dev.kemiri.assistant.ui.currentLocale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

enum class PushState { Unsupported, Blocked, Off, On }

/**
 * What the server pushes (`src/lib/notifications.ts`): `url` is relative to
 * the app, e.g. `c/<id>`. [chat] is the chat the notification answers into:
 * a reply typed into it (a finished reply has one), or the answer to its
 * [question], the guard's, which it can allow or refuse. [reminder] is the
 * reminder going off, which the notification can snooze or mark done, and
 * [at] the time it was for: the phone rings reminders itself too, and shows
 * each time once ([dev.kemiri.assistant.offline.ReminderAlarms]).
 */
data class PushMessage(
    val title: String,
    val body: String,
    val url: String,
    val tag: String,
    val chat: String? = null,
    val reminder: Long? = null,
    val question: String? = null,
    val at: Long? = null,
) {
    companion object {
        /** An FCM data message; null for one that takes a notification away ([isClear]). */
        fun of(data: Map<String, String>): PushMessage? {
            if (isClear(data)) return null
            return PushMessage(
                data["title"] ?: "Kemiri Assistant",
                data["body"] ?: "",
                data["url"] ?: "",
                data["tag"] ?: "",
                data["chat"]?.takeIf { it.isNotBlank() },
                data["reminder"]?.toLongOrNull(),
                data["question"]?.takeIf { it.isNotBlank() },
                data["at"]?.toLongOrNull(),
            )
        }

        /** The user answered the chat elsewhere: its notification goes. */
        fun isClear(data: Map<String, String>) = data["type"] == "clear"
    }
}

/** How a reply typed into a notification is going. */
sealed interface ReplyState {
    data object Sending : ReplyState
    data object Sent : ReplyState
    /** Offline: it goes when the network is back. */
    data object Queued : ReplyState
    data class Failed(val error: String) : ReplyState
}

/** One notification per chat for a reply: a newer one replaces it, and opening the chat clears it. */
fun chatTag(sessionId: String) = "chat:$sessionId"

/**
 * A guard question gets its own tag, so several pending in one chat do not
 * replace each other and each keeps its own Allow / Don't allow (the web's
 * `questionTag`: `chat:<id>:q:<request>`).
 */
fun questionTagPrefix(sessionId: String) = "${chatTag(sessionId)}:q:"

/** Whether [tag] is one of the chat's question notifications, not its reply. */
fun isQuestionTagOf(sessionId: String, tag: String) = tag.startsWith(questionTagPrefix(sessionId))

private const val CHANNEL = "replies"
private const val ID = 1

class Push(private val context: Context, private val api: AssistantApi, private val settings: Settings, private val scope: CoroutineScope) {
    var state by mutableStateOf(PushState.Unsupported)
        private set
    var busy by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set

    private var useFcm = false
    private var confirmPending = false
    private var registrationTimeout: Job? = null
    private val signedIn get() = context.app.session.state.value == SignIn.In

    private fun permitted() = Build.VERSION.SDK_INT < 33 ||
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    init {
        scope.launch {
            snapshotFlow { context.app.offline.catalog?.assistantName ?: DEFAULT_ASSISTANT_NAME }
                .collect { createChannel(it) }
        }
    }

    private fun createChannel(name: String) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, context.getString(R.string.push_channel), NotificationManager.IMPORTANCE_HIGH).apply {
                description = context.getString(R.string.push_channel_description, name)
            },
        )
    }

    /** A private build uses FCM only when its server has the matching sender. */
    fun sync() {
        if (!signedIn || busy) return
        busy = true
        scope.launch {
            runCatching {
                useFcm = Fcm.available(context) && api.pushAvailable()
                when {
                    !useFcm && UnifiedPush.getDistributors(context).isEmpty() -> {
                        state = PushState.Unsupported
                        busy = false
                    }
                    settings.notifications.value -> enable(permitted(), confirm = confirmPending)
                    else -> { state = PushState.Off; busy = false }
                }
            }.onFailure { registrationFailed(it) }
        }
    }

    fun enable(granted: Boolean, confirm: Boolean = true) {
        busy = true
        error = null
        scope.launch {
            runCatching {
                settings.setNotifications(true)
                if (!granted) {
                    state = PushState.Blocked
                    busy = false
                } else if (useFcm) {
                    val token = Fcm.token()
                    settings.pushToken.value?.takeIf { it != token }?.let { api.unregisterPush(it) }
                    api.registerPush(token, currentLocale(), confirm)
                    settings.setPushToken(token)
                    registered()
                } else {
                    if (UnifiedPush.getSavedDistributor(context) == null) {
                        UnifiedPush.saveDistributor(context, UnifiedPush.getDistributors(context).first())
                    }
                    val key = api.pushPublicKey()
                    confirmPending = confirm
                    registrationTimeout = scope.launch {
                        delay(30000)
                        registrationFailed()
                    }
                    UnifiedPush.register(context, vapid = key)
                }
            }.onFailure { registrationFailed(it) }
        }
    }

    fun newEndpoint(endpoint: PushEndpoint) {
        if (!signedIn || useFcm || !settings.notifications.value) return
        val keys = endpoint.pubKeySet ?: return registrationFailed()
        scope.launch {
            runCatching {
                api.registerUnified(endpoint.url, keys.pubKey, keys.auth, currentLocale(), confirmPending)
                // The distributor can accept a post while its listener is stopped.
                // On first enable, wait for the encrypted test notification itself.
                if (!confirmPending) registered()
            }.onFailure { registrationFailed(it) }
        }
    }

    fun confirmed() {
        if (confirmPending) registered()
    }

    private fun registered() {
        registrationTimeout?.cancel()
        confirmPending = false
        state = PushState.On
        error = null
        busy = false
    }

    fun registrationFailed(cause: Throwable? = null) {
        registrationTimeout?.cancel()
        if (cause != null) fail(cause) else error = context.getString(R.string.push_distributor_failed)
        state = PushState.Off
        busy = false
    }

    fun unregistered() {
        if (!useFcm && signedIn && settings.notifications.value) {
            registrationFailed()
            scope.launch { runCatching { api.unregisterUnified() }.onFailure { fail(it) } }
        }
    }

    /** Keep the preference for pairing again, but destroy the old decryption keys. */
    suspend fun signedOut() {
        registrationTimeout?.cancel()
        confirmPending = false
        error = null
        state = PushState.Off
        busy = false
        runCatching {
            if (UnifiedPush.getSavedDistributor(context) != null) UnifiedPush.unregister(context)
            if (useFcm) settings.pushToken.value?.let { api.unregisterPush(it) }
            else api.unregisterUnified()
        }.onFailure { fail(it) }
        settings.setPushToken(null)
    }

    fun disable() {
        busy = true
        error = null
        scope.launch {
            settings.setNotifications(false)
            signedOut()
            if (useFcm) runCatching { Fcm.forget() }.onFailure { fail(it) }
        }
    }

    private fun fail(e: Throwable) {
        error = context.getString(R.string.notifications_failed, e.message ?: e.javaClass.simpleName)
    }

    /**
     * Shows a pushed message, replacing the one with the same tag; a
     * finished reply can be answered in place, a guard question allowed or
     * refused, and a reminder snoozed or marked done.
     */
    fun show(message: PushMessage) {
        if (!permitted()) return
        val builder = builder(message).setStyle(NotificationCompat.BigTextStyle().bigText(message.body))
        if (message.question != null) questionActions(message, builder)
        else if (message.chat != null) builder.addAction(replyAction(message))
        if (message.reminder != null) {
            builder.addAction(reminderAction(message, ReminderActionReceiver.SNOOZE, R.string.push_reminder_snooze))
            builder.addAction(reminderAction(message, ReminderActionReceiver.DONE, R.string.push_reminder_done))
        }
        notify(message, builder)
    }

    /** A reminder's notification, again, saying why snoozing or marking it done failed. */
    fun showReminderFailed(message: PushMessage, error: String) {
        if (!permitted()) return
        val builder = builder(message)
            .setSubText(context.getString(R.string.push_reminder_failed, error))
            .setStyle(NotificationCompat.BigTextStyle().bigText(message.body))
            .setOnlyAlertOnce(true)
            .setSilent(true)
        builder.addAction(reminderAction(message, ReminderActionReceiver.SNOOZE, R.string.push_reminder_snooze))
        builder.addAction(reminderAction(message, ReminderActionReceiver.DONE, R.string.push_reminder_done))
        notify(message, builder)
    }

    /**
     * A guard question's notification says nothing on the lock screen but
     * that a question waits, and Allow works only once the phone is
     * unlocked; Don't allow needs nothing.
     */
    private fun questionActions(message: PushMessage, builder: NotificationCompat.Builder) {
        builder
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(publicQuestion(message))
            .addAction(questionAction(message, QuestionActionReceiver.DENY, R.string.guard_deny, unlocked = false))
            .addAction(questionAction(message, QuestionActionReceiver.ALLOW, R.string.guard_allow, unlocked = true))
    }

    /**
     * The lock screen's version of a guard question: it says only that one
     * waits, but keeps its two answers. "Don't allow" answers without an
     * unlock; "Allow" asks for one first, as answering safely needs it.
     */
    private fun publicQuestion(message: PushMessage): Notification =
        NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(0xFF6366F1.toInt())
            .setContentTitle(context.getString(R.string.app_name))
            .setContentText(context.getString(R.string.push_question_hidden))
            .addAction(questionAction(message, QuestionActionReceiver.DENY, R.string.guard_deny, unlocked = false))
            .addAction(questionAction(message, QuestionActionReceiver.ALLOW, R.string.guard_allow, unlocked = true))
            .build()

    /** "Allow" or "Don't allow" on a guard question's notification, going to [QuestionActionReceiver]. */
    private fun questionAction(message: PushMessage, action: String, label: Int, unlocked: Boolean): NotificationCompat.Action {
        val intent = Intent(context, QuestionActionReceiver::class.java).setAction(action).putExtras(extrasOf(message))
        val pending = PendingIntent.getBroadcast(context, "$action:${message.tag}".hashCode(), intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return NotificationCompat.Action.Builder(R.drawable.ic_notification, context.getString(label), pending)
            .setShowsUserInterface(false)
            .setAuthenticationRequired(unlocked)
            .build()
    }

    /**
     * A guard question's notification, again, saying why answering it
     * failed ([error]), with its buttons; or, when it had closed, only
     * that, with none.
     */
    fun showQuestionFailed(message: PushMessage, error: String?) {
        if (!permitted()) return
        val builder = builder(message)
            .setSubText(error?.let { context.getString(R.string.push_question_failed, it) } ?: context.getString(R.string.ui_request_closed))
            .setStyle(NotificationCompat.BigTextStyle().bigText(message.body))
            .setOnlyAlertOnce(true)
            .setSilent(true)
        if (error != null) questionActions(message, builder)
        notify(message, builder)
    }

    /** "Snooze 1 h" or "Done" on a reminder's notification, going to [ReminderActionReceiver]. */
    private fun reminderAction(message: PushMessage, action: String, label: Int): NotificationCompat.Action {
        val intent = Intent(context, ReminderActionReceiver::class.java).setAction(action).putExtras(extrasOf(message))
        val pending = PendingIntent.getBroadcast(context, "$action:${message.tag}".hashCode(), intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return NotificationCompat.Action.Builder(R.drawable.ic_notification, context.getString(label), pending)
            .setShowsUserInterface(false)
            .build()
    }

    /**
     * Shows how a reply typed into [message]'s notification is going: the
     * reply under the message, quietly, and the reply action back if it
     * failed. The next reply from the assistant replaces it.
     */
    fun showReply(message: PushMessage, reply: String, state: ReplyState) {
        if (!permitted()) return
        val status = when (state) {
            ReplyState.Sending -> context.getString(R.string.push_reply_sending)
            ReplyState.Sent -> context.getString(R.string.push_reply_sent)
            ReplyState.Queued -> context.getString(R.string.push_reply_queued)
            is ReplyState.Failed -> context.getString(R.string.push_reply_failed, state.error)
        }
        val text = replyText(message.body, reply)
        val builder = builder(message)
            .setContentText(reply)
            .setSubText(status)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setOnlyAlertOnce(true)
            .setSilent(true)
        if (state is ReplyState.Failed) builder.addAction(replyAction(message))
        notify(message, builder)
    }

    private fun builder(message: PushMessage): NotificationCompat.Builder {
        val intent = Intent(context, MainActivity::class.java)
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(EXTRA_URL, message.url)
        val pending = PendingIntent.getActivity(context, message.tag.hashCode(), intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(0xFF6366F1.toInt())
            .setContentTitle(message.title)
            .setContentText(message.body)
            .setAutoCancel(true)
            .setContentIntent(pending)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
    }

    /** "Reply", typed or dictated in the notification, going to [ReplyReceiver]. */
    private fun replyAction(message: PushMessage): NotificationCompat.Action {
        val input = RemoteInput.Builder(KEY_REPLY).setLabel(context.getString(R.string.push_reply_hint, context.app.offline.catalog?.assistantName ?: DEFAULT_ASSISTANT_NAME)).build()
        val intent = Intent(context, ReplyReceiver::class.java).putExtras(extrasOf(message))
        // Mutable: Android puts the typed text into it.
        val pending = PendingIntent.getBroadcast(context, message.tag.hashCode(), intent, PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return NotificationCompat.Action.Builder(R.drawable.ic_notification, context.getString(R.string.push_reply), pending)
            .addRemoteInput(input)
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
            .setShowsUserInterface(false)
            .setAllowGeneratedReplies(false)
            .build()
    }

    private fun notify(message: PushMessage, builder: NotificationCompat.Builder) {
        @Suppress("MissingPermission")
        NotificationManagerCompat.from(context).notify(message.tag.ifEmpty { null }, ID, builder.build())
    }

    /** Opening a chat clears its notification. */
    fun clear(tag: String) {
        NotificationManagerCompat.from(context).cancel(tag, ID)
    }

    /**
     * Opening a chat clears its reply notification and every question
     * notification it has out, each of which has its own tag.
     */
    fun clearChat(sessionId: String) {
        val manager = NotificationManagerCompat.from(context)
        manager.cancel(chatTag(sessionId), ID)
        val active = runCatching { context.getSystemService(NotificationManager::class.java)?.activeNotifications }.getOrNull() ?: return
        for (notification in active) {
            val tag = notification.tag ?: continue
            if (isQuestionTagOf(sessionId, tag)) manager.cancel(tag, notification.id)
        }
    }

    companion object {
        const val EXTRA_URL = "dev.kemiri.assistant.URL"
        const val KEY_REPLY = "dev.kemiri.assistant.REPLY"
        private const val EXTRA_TITLE = "dev.kemiri.assistant.TITLE"
        private const val EXTRA_BODY = "dev.kemiri.assistant.BODY"
        private const val EXTRA_TAG = "dev.kemiri.assistant.TAG"
        private const val EXTRA_CHAT = "dev.kemiri.assistant.CHAT"
        private const val EXTRA_REMINDER = "dev.kemiri.assistant.REMINDER"
        private const val EXTRA_QUESTION = "dev.kemiri.assistant.QUESTION"
        private const val EXTRA_AT = "dev.kemiri.assistant.AT"

        fun extrasOf(message: PushMessage) = Bundle().apply {
            putString(EXTRA_TITLE, message.title)
            putString(EXTRA_BODY, message.body)
            putString(EXTRA_URL, message.url)
            putString(EXTRA_TAG, message.tag)
            putString(EXTRA_CHAT, message.chat)
            if (message.reminder != null) putLong(EXTRA_REMINDER, message.reminder)
            putString(EXTRA_QUESTION, message.question)
            if (message.at != null) putLong(EXTRA_AT, message.at)
        }

        /** The message a notification's action came from: a chat's, or a reminder's. */
        fun messageOf(extras: Bundle?): PushMessage? {
            val chat = extras?.getString(EXTRA_CHAT)
            val reminder = extras?.getLong(EXTRA_REMINDER, 0L)?.takeIf { it > 0 }
            if (extras == null || (chat == null && reminder == null)) return null
            return PushMessage(
                extras.getString(EXTRA_TITLE) ?: "Kemiri Assistant",
                extras.getString(EXTRA_BODY) ?: "",
                extras.getString(EXTRA_URL) ?: "",
                extras.getString(EXTRA_TAG) ?: "",
                chat,
                reminder,
                extras.getString(EXTRA_QUESTION),
                extras.getLong(EXTRA_AT, 0L).takeIf { it > 0 },
            )
        }

        /** the assistant's message with the reply under it, as the notification shows it after replying. */
        fun replyText(body: String, reply: String) = "$body\n\n↳ $reply"
    }
}

/**
 * A reply typed into a chat's notification: sent to the chat (queued after
 * a run that is going), with the notification showing how it goes. The
 * server takes the notification away on the other devices, and the assistant's
 * answer comes as the next one.
 */
class ReplyReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val message = Push.messageOf(intent.extras) ?: return
        val chat = message.chat ?: return
        val reply = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(Push.KEY_REPLY)?.toString()?.trim()
        if (reply.isNullOrEmpty()) return
        val app = context.app
        app.push.showReply(message, reply, ReplyState.Sending)
        val result = goAsync()
        app.scope.launch {
            val change = SendMessage(changeId(), System.currentTimeMillis(), chat, reply, behavior = "followUp")
            val state = when (val outcome = app.offline.submit(change)) {
                is Outcome.Sent -> ReplyState.Sent
                is Outcome.Queued -> ReplyState.Queued
                is Outcome.Refused -> ReplyState.Failed(outcome.message)
                is Outcome.NeedsDecision -> ReplyState.Failed(context.getString(R.string.needs_you_toast))
            }
            app.push.showReply(message, reply, state)
            result.finish()
        }
    }
}

/**
 * "Snooze 1 h" or "Done" tapped on a reminder's notification: the server
 * snoozes it or marks it done, and the notification goes; when that
 * fails, it stays, saying why.
 */
class ReminderActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val message = Push.messageOf(intent.extras) ?: return
        val id = message.reminder ?: return
        val app = context.app
        val result = goAsync()
        app.scope.launch {
            try {
                app.offline.awaitLoaded()
                val reminder = app.offline.reminders?.firstOrNull { it.id == id }
                val now = System.currentTimeMillis()
                // A snooze is its time, an hour from now, so one made offline means then.
                val outcome = when (intent.action) {
                    SNOOZE -> reminder?.let { app.offline.remind(it, ReminderAction.Set, at = snoozeTime(now)) }
                        ?: app.offline.submit(ReminderChange(changeId(), now, id, ReminderAction.Set, at = snoozeTime(now)))
                    DONE -> reminder?.let { app.offline.remind(it, ReminderAction.Done) }
                        ?: app.offline.submit(ReminderChange(changeId(), now, id, ReminderAction.Done))
                    else -> return@launch
                }
                when (outcome) {
                    is Outcome.Refused -> app.push.showReminderFailed(message, outcome.message)
                    // Offline too: the phone's alarm follows what the user did.
                    else -> app.push.clear(message.tag)
                }
            } finally {
                result.finish()
            }
        }
    }

    companion object {
        const val SNOOZE = "dev.kemiri.assistant.REMINDER_SNOOZE"
        const val DONE = "dev.kemiri.assistant.REMINDER_DONE"
    }
}

/**
 * "Allow" or "Don't allow" tapped on a guard question's notification: the
 * answer goes to the chat, as from its dialog, and the notification goes.
 * When the question had closed, the notification says so; when answering
 * failed, it stays with its buttons, saying why.
 */
class QuestionActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val message = Push.messageOf(intent.extras) ?: return
        val chat = message.chat ?: return
        val question = message.question ?: return
        val allow = when (intent.action) {
            ALLOW -> true
            DENY -> false
            else -> return
        }
        val app = context.app
        val result = goAsync()
        app.scope.launch {
            runCatching { app.api.answerUi(chat, question, buildJsonObject { put("confirmed", allow) }) }
                .onSuccess { open -> if (open) app.push.clear(message.tag) else app.push.showQuestionFailed(message, null) }
                .onFailure { app.push.showQuestionFailed(message, it.message ?: it.javaClass.simpleName) }
            result.finish()
        }
    }

    companion object {
        const val ALLOW = "dev.kemiri.assistant.QUESTION_ALLOW"
        const val DENY = "dev.kemiri.assistant.QUESTION_DENY"
    }
}
