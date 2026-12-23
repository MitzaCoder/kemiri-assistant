package dev.kemiri.assistant.offline

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.edit
import dev.kemiri.assistant.R
import dev.kemiri.assistant.app
import dev.kemiri.assistant.data.Reminder
import dev.kemiri.assistant.push.Push
import dev.kemiri.assistant.push.PushMessage
import kotlinx.coroutines.launch

/**
 * Reminders going off from the phone itself (`docs/OFFLINE.md`), so they do
 * offline too: an exact alarm for each reminder set in the phone's copy,
 * showing the notification the server's push would, with Snooze and Done.
 * The server still pushes; each reminder shows once at each time, from
 * whichever comes first ([firstShow]).
 */
class ReminderAlarms(private val context: Context, private val offline: Offline, private val push: Push) {
    private val prefs = context.getSharedPreferences("reminder-alarms", Context.MODE_PRIVATE)

    init {
        offline.onReminders = { schedule() }
        schedule()
    }

    private fun pending(id: Long, at: Long): PendingIntent = PendingIntent.getBroadcast(
        context,
        id.toInt(),
        Intent(context, ReminderAlarmReceiver::class.java).putExtra(EXTRA_ID, id).putExtra(EXTRA_AT, at),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    /** An alarm for each reminder to ring ([remindersToRing]), and none for the rest. */
    @Synchronized
    fun schedule(now: Long = System.currentTimeMillis()) {
        // Before the copy is read there are no reminders yet, not none: cancelling would lose them.
        if (!offline.loaded) return
        val alarms = context.getSystemService(AlarmManager::class.java)
        val shown = prefs.getStringSet(KEY_SHOWN, emptySet())!!
        val before = prefs.getStringSet(KEY_ALARMS, emptySet())!!
        val wanted = remindersToRing(offline.reminders.orEmpty(), shown, now)
        val ids = wanted.map { it.first.id.toString() }.toSet()
        // Extras are not part of an alarm's identity: any time cancels it.
        for (id in before - ids) id.toLongOrNull()?.let { alarms.cancel(pending(it, 0)) }
        val exact = alarms.canScheduleExactAlarms()
        for ((reminder, at) in wanted) {
            val intent = pending(reminder.id, reminder.at)
            if (exact) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
            else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
        }
        prefs.edit {
            putStringSet(KEY_ALARMS, ids)
            putStringSet(KEY_SHOWN, recentRings(shown, now))
        }
    }

    /**
     * Whether reminder [id] at [at] is shown for the first time, noting that
     * it is; true when [at] is not known (a server too old to say).
     */
    @Synchronized
    fun firstShow(id: Long, at: Long?): Boolean {
        if (at == null) return true
        val key = ringKey(id, at)
        val shown = prefs.getStringSet(KEY_SHOWN, emptySet())!!
        if (key in shown) return false
        // Written at once: a push right after, in another process start, must see it.
        prefs.edit(commit = true) { putStringSet(KEY_SHOWN, shown + key) }
        return true
    }

    /**
     * A reminder set offline as [local] got the server's id, [real]: what
     * rang under the phone's id counts as rung under the server's, so its
     * push does not show it again.
     */
    @Synchronized
    fun moved(local: Long, real: Long) {
        val shown = prefs.getStringSet(KEY_SHOWN, emptySet())!!
        val moved = shown.map { key -> if (key.substringBefore('@') == local.toString()) ringKey(real, key.substringAfter('@').toLong()) else key }.toSet()
        prefs.edit(commit = true) { putStringSet(KEY_SHOWN, moved) }
        schedule()
    }

    /** The alarm of reminder [id] for [at] went off: shown if it is still set for then and not shown yet. */
    fun ring(id: Long, at: Long) {
        val reminder = offline.reminders?.firstOrNull { it.id == id }
        // Moved, done or gone since, as the phone's copy has it: its own alarm, if any, rings instead.
        if (reminder != null && reminder.set && reminder.at == at && firstShow(id, at)) push.show(messageOf(reminder))
        schedule()
    }

    /** The notification the server's push would show (`pushOf`), in the app's language. */
    private fun messageOf(reminder: Reminder): PushMessage {
        val from = fromOf(reminder)
        return PushMessage(
            title = reminder.text,
            body = from?.let { context.getString(R.string.push_reminder_body, it) } ?: context.getString(R.string.push_reminder_body_plain),
            url = "reminders?id=${reminder.id}",
            tag = "reminder:${reminder.id}",
            reminder = reminder.id,
            at = reminder.at,
        )
    }

    companion object {
        const val EXTRA_ID = "dev.kemiri.assistant.REMINDER_ID"
        const val EXTRA_AT = "dev.kemiri.assistant.REMINDER_AT"
        private const val KEY_ALARMS = "alarms"
        private const val KEY_SHOWN = "shown"
    }
}

/** A reminder's time came: shows it from the phone's copy, offline too, once the copy is read. */
class ReminderAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getLongExtra(ReminderAlarms.EXTRA_ID, 0L).takeIf { it > 0 } ?: return
        val at = intent.getLongExtra(ReminderAlarms.EXTRA_AT, 0L)
        val app = context.app
        val result = goAsync()
        app.scope.launch {
            try {
                app.offline.awaitLoaded()
                app.reminderAlarms.ring(id, at)
            } finally {
                result.finish()
            }
        }
    }
}

/** Alarms go with a restart or an update: set them again from the phone's copy. */
class ReminderBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED &&
            intent.action != AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED
        ) return
        val app = context.app
        val result = goAsync()
        app.scope.launch {
            try {
                app.offline.awaitLoaded()
                app.reminderAlarms.schedule()
            } finally {
                result.finish()
            }
        }
    }
}
