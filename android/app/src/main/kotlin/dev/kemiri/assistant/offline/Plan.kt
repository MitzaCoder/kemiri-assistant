package dev.kemiri.assistant.offline

import dev.kemiri.assistant.data.PhoneNotification
import dev.kemiri.assistant.data.Reminder
import dev.kemiri.assistant.data.SessionSummary
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import dev.kemiri.assistant.ui.phone.whoOf

/** Chats changed or opened within this long stay on the phone (`docs/OFFLINE.md`). */
const val KEEP_CHATS_MS = 30 * 24 * 60 * 60_000L

/** The server keeps notifications this long (`KEEP_DAYS`); so does the phone. */
const val KEEP_NOTIFICATIONS_MS = 30 * 24 * 60 * 60_000L

/**
 * The chats to keep: those changed in the last month, and those opened
 * here in the last month, older or not; none the server no longer has.
 */
fun chatsToKeep(chats: List<SessionSummary>, kept: Map<String, KeptChat>, now: Long): Set<String> =
    chats.filter { c -> c.modified >= now - KEEP_CHATS_MS || (kept[c.id]?.openedAt ?: 0) >= now - KEEP_CHATS_MS }
        .map { it.id }.toSet()

/** Of the chats to keep, those whose copy is missing or older than the list says, the last changed first. */
fun chatsToFetch(chats: List<SessionSummary>, keep: Set<String>, kept: Map<String, KeptChat>): List<String> =
    chats.filter { it.id in keep && (kept[it.id]?.revision.isNullOrEmpty() || kept[it.id]?.revision != it.revision) }
        .sortedByDescending { it.modified }
        .map { it.id }

/**
 * The media a JSON tree names: images kept by id (`{ type: "image",
 * media }`) and the files cards carry (`{ media, mime }`), whatever the card.
 */
fun mediaIn(element: JsonElement?, into: MutableSet<String> = mutableSetOf()): MutableSet<String> {
    when (element) {
        is JsonObject -> {
            val id = (element["media"] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
            if (id != null && OfflineStore.MEDIA_ID.matches(id) && ("mime" in element || "mimeType" in element)) into.add(id)
            for (value in element.values) mediaIn(value, into)
        }
        is JsonArray -> for (value in element) mediaIn(value, into)
        else -> {}
    }
    return into
}

/**
 * The notifications kept after a sync: [incoming] replaces what the phone
 * had of the same id, or everything when [full]; those older than the
 * server keeps are dropped. Newest first.
 */
fun mergeNotifications(kept: List<PhoneNotification>, incoming: List<PhoneNotification>, full: Boolean, now: Long): List<PhoneNotification> {
    val byId = LinkedHashMap<Long, PhoneNotification>()
    if (!full) for (n in kept) byId[n.id] = n
    for (n in incoming) byId[n.id] = n
    return byId.values.filter { it.postedAt >= now - KEEP_NOTIFICATIONS_MS }
        .sortedWith(compareByDescending<PhoneNotification> { it.postedAt }.thenByDescending { it.id })
}

/** The history a device keeps, the most the server sends in a whole snapshot (`MAX_HISTORY`). */
const val MAX_HISTORY = 500

/**
 * The reminders kept with what changed: the ids deleted go first (so one a
 * later insert reused is the new row, not a tombstone), changed rows
 * overwrite, then the cap. [full] starts from nothing but [incoming].
 */
fun mergeReminders(kept: List<Reminder>, incoming: List<Reminder>, deleted: List<Long>, full: Boolean): List<Reminder> {
    val byId = LinkedHashMap<Long, Reminder>()
    if (!full) for (r in kept) byId[r.id] = r
    for (id in deleted) byId.remove(id)
    for (r in incoming) byId[r.id] = r
    return capReminders(byId.values.toList())
}

/**
 * What a device keeps: every pending reminder, then at most [MAX_HISTORY] of
 * the history, last closed first — as `ReminderStore.all` sends a whole one.
 */
fun capReminders(all: List<Reminder>): List<Reminder> {
    val open = all.filter { it.status == "suggested" || it.status == "set" }
        .sortedWith(compareBy<Reminder> { it.at }.thenBy { it.id })
    val history = all.filterNot { it.status == "suggested" || it.status == "set" }
        .sortedWith(compareByDescending<Reminder> { it.closedAt ?: 0L }.thenByDescending { it.id })
        .take(MAX_HISTORY)
    return open + history
}

/**
 * A reminder set whose time passed less than this ago, not shown yet,
 * still rings when the phone looks: it was off, or asleep past the alarm.
 */
const val LATE_RING_MS = 12 * 60 * 60_000L

/** Which reminder at which time: shown once, by the phone's alarm or the server's push. */
fun ringKey(id: Long, at: Long) = "$id@$at"

/**
 * The reminders the phone rings itself, each with when: those set, at
 * their time, or now for one just past; none it has shown at that time.
 */
fun remindersToRing(reminders: List<Reminder>, shown: Set<String>, now: Long): List<Pair<Reminder, Long>> =
    reminders.filter { it.set && it.at >= now - LATE_RING_MS && ringKey(it.id, it.at) !in shown }
        .map { it to maxOf(it.at, now) }

/** The keys still worth keeping: those of times less than two days old. */
fun recentRings(shown: Set<String>, now: Long): Set<String> =
    shown.filter { key -> key.substringAfter('@').toLongOrNull()?.let { it >= now - 2 * 24 * 60 * 60_000L } == true }.toSet()

/** Where a reminder came from, as its push says (`fromOf` on the server): the notification's app and who, or the chat. */
fun fromOf(reminder: Reminder): String? {
    val first = reminder.notifications.firstOrNull() ?: return reminder.chat?.title
    val who = whoOf(first.asNotification())
    return if (who == first.app) first.app else "${first.app} · $who"
}
