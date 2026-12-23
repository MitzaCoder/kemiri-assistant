package dev.kemiri.assistant.offline

import dev.kemiri.assistant.data.CheckinOverview
import dev.kemiri.assistant.data.CheckinSettings
import dev.kemiri.assistant.data.ModelCatalog
import dev.kemiri.assistant.data.ModelRef
import dev.kemiri.assistant.data.PhoneNotification
import dev.kemiri.assistant.data.Reminder
import dev.kemiri.assistant.data.ReminderSource
import dev.kemiri.assistant.data.SessionSummary
import dev.kemiri.assistant.data.TaskInfo
import dev.kemiri.assistant.data.TaskInput
import dev.kemiri.assistant.data.TriageState
import dev.kemiri.assistant.data.WireJson
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject

// What the screens show while changes wait for the server: the phone's
// copies with the queued changes done to them, as the server will do them.
// Pure, for tests.

private const val MIN = 60_000L

/** When a snooze of [minutes] made at [madeAt] ends: on the next 5 minutes, as the server's `snoozeTime`. */
fun snoozeTime(madeAt: Long, minutes: Int = 60): Long = (madeAt + minutes * MIN + 5 * MIN - 1) / (5 * MIN) * (5 * MIN)

/** A notification a reminder made offline is about, as the reminder keeps it. */
private fun sourceOf(n: PhoneNotification) =
    ReminderSource(n.id, n.app, n.packageName, n.conversation, n.sender, n.title, n.text, n.postedAt, kept = true)

/** The reminders with the queued changes done to them; one made offline has a negative id until the server makes it. */
fun remindersWith(kept: List<Reminder>, changes: List<Change>, notifications: List<PhoneNotification> = emptyList()): List<Reminder> {
    val list = kept.toMutableList()
    for (c in changes.filterIsInstance<ReminderChange>()) {
        if (c.action == ReminderAction.Create) {
            val sources = c.notifications.mapNotNull { id -> notifications.firstOrNull { it.id == id }?.let(::sourceOf) }
            list += Reminder(c.reminder, c.text ?: "", c.at ?: c.madeAt, "set", "user", createdAt = c.madeAt, updatedAt = c.madeAt, editedAt = c.madeAt, notifications = sources)
            continue
        }
        val i = list.indexOfFirst { it.id == c.reminder }
        if (i < 0) continue
        val r = list[i]
        when (c.action) {
            ReminderAction.Set -> list[i] = r.copy(status = "set", text = c.text ?: r.text, at = c.at ?: r.at, closedAt = null)
            ReminderAction.Done -> list[i] = r.copy(status = "done", closedAt = c.madeAt)
            ReminderAction.Cancel -> list[i] = r.copy(status = if (r.suggested) "dismissed" else "cancelled", closedAt = c.madeAt)
            ReminderAction.Delete -> list.removeAt(i)
            ReminderAction.Create -> {}
        }
    }
    return list
}

/** The reminders a queued change is about: they show as waiting to sync. */
fun pendingReminders(changes: List<Change>): Set<Long> = changes.filterIsInstance<ReminderChange>().map { it.reminder }.toSet()

/** The messages waiting to go to [chat], oldest first. */
fun queuedMessages(changes: List<Change>, chat: String): List<SendMessage> = changes.filterIsInstance<SendMessage>().filter { it.chat == chat }

/**
 * The chat list with the queued changes done to it: chats started offline
 * (named after their first message), chats with messages waiting moved up
 * as the server will, tags changed, chats deleted. The last changed first.
 */
fun chatsWith(kept: List<SessionSummary>, changes: List<Change>): List<SessionSummary> {
    val list = kept.toMutableList()
    for (c in changes) {
        val i = list.indexOfFirst { it.id == (c as? SendMessage)?.chat ?: (c as? TagsChange)?.chat ?: (c as? DeleteChat)?.chat }
        when (c) {
            is NewChat -> {
                val first = changes.filterIsInstance<SendMessage>().firstOrNull { it.chat == c.chat }
                val title = first?.text?.replace(Regex("\\s+"), " ")?.trim()?.take(80) ?: ""
                list += SessionSummary(c.chat, title, created = c.madeAt, modified = c.madeAt)
            }
            is SendMessage -> if (i >= 0) list[i] = list[i].let { it.copy(modified = maxOf(it.modified, c.madeAt), messageCount = it.messageCount + 1) }
            is TagsChange -> if (i >= 0) list[i] = list[i].let { it.copy(tags = mergeSet(c.base, c.tags, it.tags).sorted()) }
            is DeleteChat -> if (i >= 0) list.removeAt(i)
            else -> {}
        }
    }
    return list.sortedByDescending { it.modified }
}

/** What each side added and removed, done to what it is now (`mergeSet` on the server). */
fun mergeSet(base: List<String>, mine: List<String>, theirs: List<String>): List<String> {
    val added = mine.filter { it !in base }
    val removed = base.filter { it !in mine }
    return (theirs + added).distinct().filter { it !in removed }
}

/** A task's fields as `TaskInput` has them, as a change says what it was made on. */
fun inputOf(task: TaskInfo) = TaskInput(task.title, task.prompt, task.schedule, task.sessionId, task.model, task.thinkingLevel, task.enabled)

/** The tasks with the queued changes done to them; one made offline is known as `local-…` until the server makes it. */
fun tasksWith(kept: List<TaskInfo>, changes: List<Change>): List<TaskInfo> {
    val list = kept.toMutableList()
    for (c in changes.filterIsInstance<TaskChange>()) {
        val i = list.indexOfFirst { it.id == c.task }
        when (c.action) {
            TaskAction.Create -> c.input?.let { input ->
                list += TaskInfo(c.task, input.title, input.prompt, input.schedule, input.sessionId, input.model, input.thinkingLevel, input.enabled ?: true)
            }
            TaskAction.Save -> if (i >= 0) c.input?.let { input ->
                list[i] = list[i].copy(
                    title = input.title, prompt = input.prompt, schedule = input.schedule, sessionId = input.sessionId,
                    model = input.model, thinkingLevel = input.thinkingLevel, enabled = input.enabled ?: list[i].enabled,
                )
            }
            TaskAction.Enabled -> if (i >= 0 && c.enabled != null) list[i] = list[i].copy(enabled = c.enabled)
            TaskAction.Delete -> if (i >= 0) list.removeAt(i)
        }
    }
    return list
}

private fun JsonObject.ref(key: String) = this[key]?.takeIf { it !is JsonNull }?.let { runCatching { WireJson.decodeFromJsonElement(ModelRef.serializer(), it) }.getOrNull() }
private fun JsonObject.text(key: String) = (this[key] as? JsonPrimitive)?.contentOrNull

/** Settings → Models with the queued changes done to it: the chats' model and effort, and each part's pick. */
fun catalogWith(catalog: ModelCatalog?, changes: List<Change>): ModelCatalog? {
    var current = catalog ?: return null
    for (c in changes.filterIsInstance<SettingsChange>()) {
        val p = c.patch
        current = current.copy(
            assistantName = p.text("assistantName") ?: current.assistantName,
            defaultModel = p.ref("defaultModel") ?: current.defaultModel,
            defaultThinkingLevel = p.text("defaultThinkingLevel") ?: current.defaultThinkingLevel,
            uses = current.uses.mapValues { (use, info) ->
                val choice = (p["uses"] as? JsonObject)?.get(use) as? JsonObject ?: return@mapValues info
                info.copy(
                    model = if ("model" in choice) choice.ref("model") else info.model,
                    thinkingLevel = if ("thinkingLevel" in choice) choice.text("thinkingLevel") else info.thinkingLevel,
                )
            },
        )
    }
    return current
}

/** Check-ins with the queued settings changes done to them. */
fun checkinsWith(overview: CheckinOverview?, changes: List<Change>): CheckinOverview? {
    var current = overview ?: return null
    for (c in changes.filterIsInstance<CheckinsChange>()) {
        val settings = WireJson.encodeToJsonElement(CheckinSettings.serializer(), current.settings).jsonObject
        val patched = runCatching { WireJson.decodeFromJsonElement(CheckinSettings.serializer(), JsonObject(settings + c.patch)) }.getOrNull() ?: continue
        current = current.copy(settings = patched)
    }
    return current
}

/** The triage switch as the last queued change left it. */
fun triageWith(state: TriageState?, changes: List<Change>): TriageState? =
    changes.filterIsInstance<TriageChange>().lastOrNull()?.let { state?.copy(enabled = it.enabled) ?: TriageState(it.enabled) } ?: state
