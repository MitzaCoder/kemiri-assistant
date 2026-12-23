package dev.kemiri.assistant.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement

/**
 * Check-ins: a few times a day the assistant asks what the user did and what is
 * worth remembering (`web/src/lib/apps/checkins/types.ts`).
 * The settings live on the server, the same for the web and the phone.
 */

@Serializable
data class CheckinEvening(val enabled: Boolean, val at: String)

@Serializable
data class CheckinQuiet(val from: String, val to: String)

@Serializable
data class CheckinSettings(
    val enabled: Boolean,
    /** `HH:MM`, soonest first. */
    val times: List<String>,
    /** Minutes either side of each time. */
    val window: Int,
    val adaptive: Boolean,
    val evening: CheckinEvening,
    val quiet: CheckinQuiet,
    /** `auto`, `ro` or `en`. */
    val language: String,
)

@Serializable
data class Checkin(
    val id: Long,
    val day: String,
    /** `time`, `evening` or `manual`. */
    val kind: String,
    val slot: String,
    /** `sending`, `pending`, `answered`, `finished`, `ignored`, `skipped` or `failed`. */
    val status: String,
    val reason: String? = null,
    val coversFrom: Long,
    val sentAt: Long? = null,
    val sessionId: String? = null,
    val answeredAt: Long? = null,
    val lastMessageAt: Long? = null,
    val finishedAt: Long? = null,
    val writes: List<String> = emptyList(),
    val error: String? = null,
)

@Serializable
data class CheckinWindow(val kind: String, val slot: String, val shift: Int, val from: Long, val to: Long)

@Serializable
data class CheckinOverview(
    val settings: CheckinSettings,
    val today: List<Checkin>,
    val upcoming: List<CheckinWindow>,
    val shifts: Map<String, Int> = emptyMap(),
)

object Checkins {
    const val MAX_TIMES = 8
    val WINDOWS = listOf(15, 30, 45, 60, 90)
    val LANGUAGES = listOf("auto", "ro", "en")

    private val CLOCK = Regex("^([01]\\d|2[0-3]):[0-5]\\d$")

    fun isTime(text: String) = CLOCK.matches(text)

    fun minutesOf(time: String): Int = time.substring(0, 2).toInt() * 60 + time.substring(3, 5).toInt()

    fun timeOf(minutes: Int): String {
        val m = ((minutes % 1440) + 1440) % 1440
        return "%02d:%02d".format(m / 60, m % 60)
    }

    /** A time moved by [minutes], around midnight. */
    fun shifted(time: String, minutes: Int) = timeOf(minutesOf(time) + minutes)

    /** Whether a minute of the day falls in the night; the same ends mean never. */
    fun inQuiet(minute: Int, quiet: CheckinQuiet): Boolean {
        val from = minutesOf(quiet.from)
        val to = minutesOf(quiet.to)
        if (from == to) return false
        return if (from < to) minute in from until to else minute >= from || minute < to
    }

    /** Times sorted, without repeats, as the server keeps them. */
    fun sorted(times: List<String>) = times.distinct().sortedBy(::minutesOf)

    /** A new time three hours after the last, or noon, on an hour not taken; null when there is none. */
    fun nextTime(times: List<String>): String? {
        if (times.size >= MAX_TIMES) return null
        var minute = times.lastOrNull()?.let { minOf(minutesOf(it) + 180, 21 * 60) } ?: (12 * 60)
        while (timeOf(minute) in times && minute < 23 * 60) minute += 60
        return timeOf(minute).takeUnless { it in times }
    }

    /** The PATCH body for the settings that changed from [before] to [after]. */
    fun patch(before: CheckinSettings, after: CheckinSettings): JsonObject = buildJsonObject {
        if (before.enabled != after.enabled) put("enabled", WireJson.encodeToJsonElement(after.enabled))
        if (before.times != after.times) put("times", WireJson.encodeToJsonElement(after.times))
        if (before.window != after.window) put("window", WireJson.encodeToJsonElement(after.window))
        if (before.adaptive != after.adaptive) put("adaptive", WireJson.encodeToJsonElement(after.adaptive))
        if (before.evening != after.evening) put("evening", WireJson.encodeToJsonElement(after.evening))
        if (before.quiet != after.quiet) put("quiet", WireJson.encodeToJsonElement(after.quiet))
        if (before.language != after.language) put("language", WireJson.encodeToJsonElement(after.language))
    }
}

/**
 * A check-in chat's first message (`web/src/lib/apps/checkins/prompt.ts`):
 * the assistant wrote it for the model, so the chat shows only a label.
 */
data class CheckinPrompt(val id: Long, val kind: String, val slot: String)

private val CHECKIN_HEADER = Regex("^\\[Assistant check-in (\\d+): (time|evening|manual) (\\d\\d:\\d\\d)[^\\]\\n]*\\]\\n\\n")

fun parseCheckinPrompt(text: String): CheckinPrompt? {
    val m = CHECKIN_HEADER.find(text) ?: return null
    return CheckinPrompt(m.groupValues[1].toLong(), m.groupValues[2], m.groupValues[3])
}

/** Chat tags (`web/src/lib/chat/tags.ts`). */
object Tags {
    const val CHECKIN = "check-in"
    const val TASK = "task"
    const val MAX = 10
    const val MAX_LENGTH = 32

    private val TAG = Regex("^[\\p{L}\\p{N}][\\p{L}\\p{N}_-]*$")

    /** Lowercase, spaces as dashes, no leading `#`; null when nothing usable is left. */
    fun normalize(text: String): String? {
        val tag = text.trim().trimStart('#').lowercase().replace(Regex("\\s+"), "-").take(MAX_LENGTH)
        return tag.takeIf { TAG.matches(it) }
    }

    /** The tags on some chats, most used first, with how many chats have each. */
    fun count(chats: List<SessionSummary>): List<Pair<String, Int>> =
        chats.flatMap { it.tags }.groupingBy { it }.eachCount().toList()
            .sortedWith(compareByDescending<Pair<String, Int>> { it.second }.thenBy { it.first })
}
