package dev.kemiri.assistant.tickets

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.edit
import dev.kemiri.assistant.MainActivity
import dev.kemiri.assistant.R
import dev.kemiri.assistant.app
import dev.kemiri.assistant.data.Ticket
import dev.kemiri.assistant.data.hourOf
import dev.kemiri.assistant.data.reminderAt
import dev.kemiri.assistant.offline.Offline
import dev.kemiri.assistant.data.ticketCodes
import dev.kemiri.assistant.push.Push
import dev.kemiri.assistant.ui.components.qrBitmap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

private const val CHANNEL = "tickets"
private const val ID = 2

/**
 * The train tickets on this phone: the server's list (the tickets app),
 * kept with the rest of what the phone keeps offline ([Offline], its
 * `tickets` dataset), so they show on a train without signal too, and a
 * notification [reminderAt] before each departure with the code to show
 * the conductor, on the lock screen.
 */
class TicketKeeper(private val context: Context, private val offline: Offline, private val scope: CoroutineScope) {
    private val prefs = context.getSharedPreferences("tickets", Context.MODE_PRIVATE)

    /** The tickets last known: from the server, else the phone's copy. */
    val tickets: List<Ticket> get() = offline.tickets

    init {
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, context.getString(R.string.tickets_channel), NotificationManager.IMPORTANCE_HIGH).apply {
                description = context.getString(R.string.tickets_channel_description)
                lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
            },
        )
        offline.onTickets = { schedule() }
        schedule()
    }

    fun find(orderId: Long): Ticket? = tickets.firstOrNull { it.orderId == orderId }

    /** Gets the list from the server if it changed; the phone's copy stays when that fails. */
    fun refresh() {
        scope.launch { offline.pull("tickets") }
    }

    private fun pending(orderId: Long): PendingIntent = PendingIntent.getBroadcast(
        context,
        orderId.toInt(),
        Intent(context, TicketAlarmReceiver::class.java).putExtra(EXTRA_ORDER, orderId),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    /**
     * An alarm for each ticket with codes whose reminder is still to come
     * (once: not again after it went off), and none for tickets gone.
     */
    fun schedule(now: Long = System.currentTimeMillis()) {
        // Before the copy is read there are no tickets yet, not none: cancelling would lose them.
        if (!offline.loaded) return
        val alarms = context.getSystemService(AlarmManager::class.java)
        val shown = prefs.getStringSet(KEY_SHOWN, emptySet())!!
        val before = prefs.getStringSet(KEY_ALARMS, emptySet())!!
        val wanted = tickets.filter { t ->
            t.orderId.toString() !in shown && hasCodes(t.card) && reminderAt(t, now) != null
        }
        for (id in before - wanted.map { it.orderId.toString() }.toSet()) id.toLongOrNull()?.let { alarms.cancel(pending(it)) }
        for (t in wanted) alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, reminderAt(t, now)!!, pending(t.orderId))
        prefs.edit {
            putStringSet(KEY_ALARMS, wanted.map { it.orderId.toString() }.toSet())
            // Tickets gone need no memory of their reminder.
            putStringSet(KEY_SHOWN, shown.intersect(tickets.map { it.orderId.toString() }.toSet()))
        }
    }

    /** The reminder of [orderId]'s departure: its train and time, and its first code, large. */
    fun remind(orderId: Long) {
        prefs.edit { putStringSet(KEY_SHOWN, prefs.getStringSet(KEY_SHOWN, emptySet())!! + orderId.toString()) }
        val ticket = find(orderId) ?: return
        val codes = ticketCodes(ticket.card, context.getString(R.string.t_code_extra), context.getString(R.string.t_code_reservation))
        if (codes.isEmpty() || !NotificationManagerCompat.from(context).areNotificationsEnabled()) return
        val card = ticket.card
        val leg = (card["legs"] as? JsonArray)?.firstOrNull() as? JsonObject
        fun JsonObject.text(key: String) = (this[key] as? JsonPrimitive)?.contentOrNull
        val train = listOfNotNull(leg?.text("rank"), leg?.text("train")).joinToString(" ")
        val intent = Intent(context, MainActivity::class.java)
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(Push.EXTRA_URL, "tickets?order=$orderId")
        val open = PendingIntent.getActivity(context, orderId.toInt(), intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val text = context.getString(R.string.tickets_notification_text, card.text("from") ?: "", card.text("to") ?: "")
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(0xFF6366F1.toInt())
            .setContentTitle(context.getString(R.string.tickets_notification_title, train, hourOf(leg?.text("dep"))))
            .setContentText(text)
            .setStyle(NotificationCompat.BigPictureStyle().bigPicture(qrBitmap(codes.first().qr)).setSummaryText(text))
            .setContentIntent(open)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            // On the lock screen too: a ticket is shown in a hurry, and says nothing private.
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setTimeoutAfter((ticket.until - System.currentTimeMillis()).coerceAtLeast(60_000L))
            .build()
        @Suppress("MissingPermission")
        NotificationManagerCompat.from(context).notify("ticket:$orderId", ID, notification)
    }

    companion object {
        const val EXTRA_ORDER = "dev.kemiri.assistant.TICKET_ORDER"
        private const val KEY_ALARMS = "alarms"
        private const val KEY_SHOWN = "shown"

        fun hasCodes(card: JsonObject) = ticketCodes(card, "", "").isNotEmpty()
    }
}

/** A ticket's departure is near: shows its reminder, from the phone's copy, offline too. */
class TicketAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val orderId = intent.getLongExtra(TicketKeeper.EXTRA_ORDER, 0L).takeIf { it > 0 } ?: return
        val app = context.app
        val result = goAsync()
        // The alarm may have started the app: its copy is read first.
        app.scope.launch {
            try {
                app.offline.awaitLoaded()
                app.tickets.remind(orderId)
            } finally {
                result.finish()
            }
        }
    }
}

/** Alarms go with a restart: set them again from the phone's copy, once it is read. */
class TicketBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val app = context.app
        val result = goAsync()
        app.scope.launch {
            try {
                app.offline.awaitLoaded()
                app.tickets.schedule()
            } finally {
                result.finish()
            }
        }
    }
}
