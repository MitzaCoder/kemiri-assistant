package dev.kemiri.assistant.offline

import dev.kemiri.assistant.data.NotificationApp
import dev.kemiri.assistant.data.NotificationList
import dev.kemiri.assistant.data.PhoneDevice
import dev.kemiri.assistant.data.PhoneNotification
import dev.kemiri.assistant.data.Reminder
import dev.kemiri.assistant.data.ReminderList
import dev.kemiri.assistant.data.SessionSummary
import dev.kemiri.assistant.data.WireJson
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.text.Normalizer

// What the screens show, from what the phone keeps: the server's own queries
// (`ReminderStore.list`, `NotificationStore.search`), done on the phone, so
// they work offline and read the same online.

private val MARKS = Regex("\\p{M}+")
private val SPACE = Regex("\\s+")

/** Lowercase without diacritics, as the server searches (`fold`): "mancare" finds "Mâncare". */
fun fold(text: String): String = Normalizer.normalize(text, Normalizer.Form.NFD).replace(MARKS, "").lowercase()

/** A search's words, folded; every one must match. */
fun wordsOf(query: String?): List<String> = fold(query ?: "").split(SPACE).filter { it.isNotEmpty() }

/** Words that match a reminder: in its text, its chat's name, or what its notifications say. */
private fun matches(r: Reminder, word: String): Boolean =
    fold("${r.text} ${r.chat?.title ?: ""}").contains(word) ||
        r.notifications.any { n -> fold(listOfNotNull(n.app, n.conversation, n.sender, n.title, n.text).joinToString(" ")).contains(word) }

/**
 * The Reminders page, as `GET /api/apps/reminders` gives it: suggestions
 * and reminders set, soonest first, and the last [historyLimit] of the
 * history, the last closed first, all narrowed by [text].
 */
fun reminderList(all: List<Reminder>, text: String?, historyLimit: Int): ReminderList {
    val words = wordsOf(text)
    val matching = all.filter { r -> words.all { matches(r, it) } }
    val pending = matching.filter { !it.past }.sortedWith(compareBy<Reminder> { it.at }.thenBy { it.id })
    val history = matching.filter { it.past }
        .sortedWith(compareByDescending<Reminder> { it.closedAt ?: 0 }.thenByDescending { it.id })
    return ReminderList(
        suggested = pending.filter { it.suggested },
        upcoming = pending.filter { it.set },
        history = history.take(historyLimit.coerceIn(0, 500)),
        historyCount = history.size,
    )
}

/**
 * The notifications page, as `GET /api/apps/notifications` gives it: the
 * last [limit], newest first, narrowed to an app (by name or package) and
 * by [text], every app with how many it has, the suggestions and
 * reminders set about those listed, and the phones that send them.
 */
fun notificationList(all: List<PhoneNotification>, reminders: List<Reminder>, app: String?, text: String?, limit: Int, devices: List<PhoneDevice> = emptyList()): NotificationList {
    val appWord = app?.trim()?.takeIf { it.isNotEmpty() }?.let(::fold)
    val words = wordsOf(text)
    val listed = all.filter { n ->
        (appWord == null || fold(n.app).contains(appWord) || fold(n.packageName).contains(appWord)) &&
            words.all { w -> fold(listOf(n.title, n.text, n.sender, n.conversation).joinToString(" ") { it ?: "" }).contains(w) }
    }.sortedWith(compareByDescending<PhoneNotification> { it.postedAt }.thenByDescending { it.id }).take(limit.coerceIn(1, 500))
    val apps = all.groupBy { it.packageName }
        .map { (pkg, list) -> NotificationApp(list.first().app, pkg, list.size) }
        .sortedWith(compareByDescending<NotificationApp> { it.count }.thenBy { it.app })
    val ids = listed.map { it.id }.toSet()
    val about = reminders.filter { !it.past && it.notifications.any { n -> n.id in ids } }
        .sortedWith(compareBy<Reminder> { it.at }.thenBy { it.id })
    return NotificationList(listed, apps, about, devices)
}

/** How many suggestions wait, for the drawer. */
fun suggestionsWaiting(all: List<Reminder>?): Int = all?.count { it.suggested } ?: 0

/** A chat found by a search, with the line where its words are, when they are in what was written. */
data class ChatHit(val chat: SessionSummary, val snippet: String?)

private fun textsOf(content: Any?): List<String> = when (content) {
    is JsonPrimitive -> listOfNotNull(content.contentOrNull)
    is JsonArray -> content.mapNotNull { block ->
        (block as? JsonObject)?.takeIf { (it["type"] as? JsonPrimitive)?.contentOrNull == "text" }
            ?.let { (it["text"] as? JsonPrimitive)?.contentOrNull }
    }
    else -> emptyList()
}

/** What a chat's copy says, to search: what the user and the assistant wrote, not tools' output. */
fun searchText(transcript: String): String {
    val messages = runCatching { WireJson.parseToJsonElement(transcript) }.getOrNull()
        ?.let { (it as? JsonObject)?.get("messages") as? JsonArray } ?: return ""
    return messages.flatMap { m ->
        val o = m as? JsonObject ?: return@flatMap emptyList()
        when ((o["role"] as? JsonPrimitive)?.contentOrNull) {
            "user", "assistant" -> textsOf(o["content"])
            else -> emptyList()
        }
    }.joinToString("\n")
}

/** The line of [text] where [word] (folded) first is, cut to about [width] characters around it. */
private fun snippetOf(text: String, word: String, width: Int = 120): String? {
    for (line in text.lineSequence()) {
        val at = fold(line).indexOf(word)
        if (at < 0) continue
        val trimmed = line.trim()
        if (trimmed.length <= width) return trimmed
        val start = (at - width / 3).coerceIn(0, (line.length - width).coerceAtLeast(0))
        val cut = line.substring(start, (start + width).coerceAtMost(line.length)).trim()
        return (if (start > 0) "…" else "") + cut + (if (start + width < line.length) "…" else "")
    }
    return null
}

/**
 * The chats whose name or copy has every word of [query], as listed
 * (the last changed first), each with the line it matched in; [texts]
 * are what the kept copies say ([searchText]).
 */
fun searchChats(chats: List<SessionSummary>, texts: Map<String, String>, query: String): List<ChatHit> {
    val words = wordsOf(query)
    if (words.isEmpty()) return emptyList()
    return chats.mapNotNull { chat ->
        val text = texts[chat.id] ?: ""
        val title = fold(chat.title)
        val body = fold(text)
        if (!words.all { title.contains(it) || body.contains(it) }) return@mapNotNull null
        ChatHit(chat, words.firstNotNullOfOrNull { w -> if (title.contains(w)) null else snippetOf(text, w) })
    }
}
