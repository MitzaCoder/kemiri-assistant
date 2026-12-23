package dev.kemiri.assistant.data

import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

/**
 * Task schedules (`web/src/lib/tasks/schedule.ts`): written and
 * shown in the server's time zone (`KEMIRI_ASSISTANT_TIME_ZONE`, [TIME_ZONE] once
 * [configure] has seen it), wherever the phone is.
 */
object Schedule {
    /**
     * The server's time zone, from the catalog it sends (`ModelCatalog.timeZone`),
     * or the phone's own until that arrives.
     */
    @Volatile
    var TIME_ZONE: String = ZoneId.systemDefault().id
        private set

    val zone: ZoneId get() = ZoneId.of(TIME_ZONE)

    /** Follows the server's zone; a blank or unknown name leaves the phone's. */
    fun configure(timeZone: String?) {
        if (timeZone.isNullOrBlank()) return
        TIME_ZONE = runCatching { ZoneId.of(timeZone) }.getOrNull()?.id ?: return
    }

    private val LOCAL_TIME = Regex("^(\\d{4})-(\\d{2})-(\\d{2})[T ](\\d{2}):(\\d{2})$")

    /** The wall-clock time of [ms] in [TIME_ZONE], as `YYYY-MM-DDTHH:MM`. */
    fun toLocalTime(ms: Long): String =
        DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm").format(Instant.ofEpochMilli(ms).atZone(zone))

    /** The instant a wall-clock time names; null when malformed or skipped by a DST change. */
    fun fromLocalTime(text: String): Long? {
        val m = LOCAL_TIME.matchEntire(text.trim()) ?: return null
        val (y, mo, d, h, mi) = m.destructured
        val local = runCatching { LocalDateTime.of(y.toInt(), mo.toInt(), d.toInt(), h.toInt(), mi.toInt()) }.getOrNull() ?: return null
        val zoned = local.atZone(zone)
        // A time in a DST gap moves forward; it doesn't exist as written.
        if (zoned.toLocalDateTime() != local) return null
        return zoned.toInstant().toEpochMilli()
    }

    private val RELATIVE_DAY = Regex("^(today|tomorrow)[T ](\\d{1,2}):(\\d{2})$", RegexOption.IGNORE_CASE)
    private val OFFSET = Regex("^\\+(\\d+)\\s*(m|min|h)$", RegexOption.IGNORE_CASE)

    /** `YYYY-MM-DD HH:MM`, `today HH:MM`, `tomorrow HH:MM` or `+30m` / `+2h`. */
    fun parseRunTime(text: String, now: Long = System.currentTimeMillis()): Long? {
        val t = text.trim()
        OFFSET.matchEntire(t)?.let { m ->
            return now + m.groupValues[1].toLong() * if (m.groupValues[2].equals("h", true)) 3_600_000 else 60_000
        }
        val rel = RELATIVE_DAY.matchEntire(t) ?: return fromLocalTime(t)
        val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        val day = if (rel.groupValues[1].equals("tomorrow", true)) today.plusDays(1) else today
        return fromLocalTime("${day}T${rel.groupValues[2].padStart(2, '0')}:${rel.groupValues[3]}")
    }

    /** "Thu 25 Sep, 08:00" in [TIME_ZONE]; the year only when it isn't this year. */
    fun formatRunTime(ms: Long, locale: Locale): String {
        val at = Instant.ofEpochMilli(ms).atZone(zone)
        val sameYear = at.year == ZonedDateTime.now(zone).year
        val pattern = android.text.format.DateFormat.getBestDateTimePattern(locale, if (sameYear) "EEEdMMMHHmm" else "EEEdMMMyHHmm")
        return DateTimeFormatter.ofPattern(pattern, locale).format(at)
    }
}

/** A cron pattern the task form can preview; the server validates it for real. */
class CronException(message: String) : Exception(message)

/**
 * Five or six fields (seconds optional), in [Schedule.TIME_ZONE]: `*`,
 * lists, ranges, steps, month and weekday names, and `?`. When both the day
 * of month and the day of week are restricted, either one matching fires,
 * as in croner's default (and Vixie cron).
 */
class Cron(pattern: String) {
    private val seconds: Set<Int>
    private val minutes: Set<Int>
    private val hours: Set<Int>
    private val days: Set<Int>
    private val months: Set<Int>
    private val weekdays: Set<Int>
    private val anyDay: Boolean
    private val anyWeekday: Boolean

    init {
        val parts = pattern.trim().split(Regex("\\s+"))
        if (parts.size !in 5..6) throw CronException("Pattern must have 5 or 6 fields, not ${parts.size}")
        val f = if (parts.size == 6) parts else listOf("0") + parts
        seconds = field(f[0], "second", 0, 59)
        minutes = field(f[1], "minute", 0, 59)
        hours = field(f[2], "hour", 0, 23)
        days = field(f[3], "day", 1, 31)
        months = field(f[4], "month", 1, 12, MONTHS)
        // 7 is Sunday as well as 0.
        weekdays = field(f[5], "weekday", 0, 7, WEEKDAYS).map { it % 7 }.toSet()
        anyDay = f[3] == "*" || f[3] == "?"
        anyWeekday = f[5] == "*" || f[5] == "?"
    }

    private fun field(text: String, name: String, min: Int, max: Int, names: List<String> = emptyList()): Set<Int> {
        if (text == "*" || text == "?") return (min..max).toSet()
        val out = mutableSetOf<Int>()
        for (part in text.split(",")) {
            val (range, step) = part.split("/").let { it[0] to it.getOrNull(1) }
            val by = step?.let { it.toIntOrNull()?.takeIf { s -> s > 0 } ?: throw CronException("Invalid step for $name: $it") } ?: 1
            fun value(v: String): Int {
                val i = names.indexOf(v.lowercase()).takeIf { it >= 0 }?.plus(if (name == "month") 1 else 0) ?: v.toIntOrNull()
                    ?: throw CronException("Invalid value for $name: $v")
                if (i !in min..max) throw CronException("Invalid value for $name: $v")
                return i
            }
            val (from, to) = when {
                range == "*" -> min to max
                "-" in range -> range.split("-", limit = 2).let { value(it[0]) to value(it[1]) }
                step != null -> value(range) to max
                else -> value(range).let { it to it }
            }
            if (from > to) throw CronException("Invalid range for $name: $range")
            for (v in from..to step by) out.add(v)
        }
        return out
    }

    private fun matchesDay(date: LocalDate): Boolean {
        val dom = date.dayOfMonth in days
        val dow = (date.dayOfWeek.value % 7) in weekdays
        return when {
            anyDay && anyWeekday -> true
            anyDay -> dow
            anyWeekday -> dom
            else -> dom || dow
        }
    }

    /** The next run strictly after [after], or null if there is none within five years. */
    fun next(after: ZonedDateTime): ZonedDateTime? {
        var t = after.truncatedTo(ChronoUnit.SECONDS).plusSeconds(1).withZoneSameInstant(Schedule.zone)
        val limit = t.plusYears(5)
        while (t.isBefore(limit)) {
            if (t.monthValue !in months) { t = t.withDayOfMonth(1).plusMonths(1).truncatedTo(ChronoUnit.DAYS); continue }
            if (!matchesDay(t.toLocalDate())) { t = t.plusDays(1).truncatedTo(ChronoUnit.DAYS); continue }
            if (t.hour !in hours) { t = t.plusHours(1).truncatedTo(ChronoUnit.HOURS); continue }
            if (t.minute !in minutes) { t = t.plusMinutes(1).truncatedTo(ChronoUnit.MINUTES); continue }
            if (t.second !in seconds) { t = t.plusSeconds(1); continue }
            return t
        }
        return null
    }

    fun nextRuns(n: Int, from: ZonedDateTime = ZonedDateTime.now(Schedule.zone)): List<ZonedDateTime> {
        val out = mutableListOf<ZonedDateTime>()
        var t = from
        while (out.size < n) {
            t = next(t) ?: break
            out.add(t)
        }
        return out
    }

    companion object {
        private val MONTHS = listOf("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
        private val WEEKDAYS = listOf("sun", "mon", "tue", "wed", "thu", "fri", "sat")
    }
}
