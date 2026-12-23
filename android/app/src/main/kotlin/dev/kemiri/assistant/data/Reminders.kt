package dev.kemiri.assistant.data

import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime

/**
 * Setting a reminder by hand (`web/src/lib/apps/reminders/times.ts`):
 * the quick times the editor offers, in [Schedule.TIME_ZONE], and the days
 * the Reminders page heads them by (`days.ts`).
 */
object Reminders {
    enum class Preset { Hour, Evening, Tomorrow }

    data class TimePreset(val id: Preset, val at: Long)

    private const val MIN = 60_000L
    private val EVENING = LocalTime.of(19, 0)
    private val MORNING = LocalTime.of(9, 0)

    /**
     * Soonest first: in an hour (on the next 5 minutes), this evening while
     * it is more than 90 minutes away, and tomorrow morning.
     */
    fun presets(now: Long): List<TimePreset> {
        val today = Instant.ofEpochMilli(now).atZone(Schedule.zone).toLocalDate()
        val step = 5 * MIN
        val hour = (now + 60 * MIN + step - 1) / step * step
        val evening = today.atTime(EVENING).atZone(Schedule.zone).toInstant().toEpochMilli()
        val tomorrow = today.plusDays(1).atTime(MORNING).atZone(Schedule.zone).toInstant().toEpochMilli()
        return buildList {
            add(TimePreset(Preset.Hour, hour))
            if (evening - now > 90 * MIN) add(TimePreset(Preset.Evening, evening))
            add(TimePreset(Preset.Tomorrow, tomorrow))
        }
    }

    /** Which day a reminder goes off, as the Reminders page heads it. */
    enum class DayKind { Today, Tomorrow, Other }

    data class Day<T>(val day: LocalDate, val kind: DayKind, val items: List<T>)

    /**
     * [items] in runs of the same day in [Schedule.TIME_ZONE], in the order
     * given. [clampPast] folds anything before today into today, as upcoming
     * reminders do (one past its time but not gone off yet is still due
     * today); the history does not, so it keeps the day it closed.
     */
    private fun <T> daysOf(items: List<T>, at: (T) -> Long, now: Long, clampPast: Boolean): List<Day<T>> {
        val today = Instant.ofEpochMilli(now).atZone(Schedule.zone).toLocalDate()
        val days = mutableListOf<Pair<LocalDate, MutableList<T>>>()
        for (item in items) {
            val local = Instant.ofEpochMilli(at(item)).atZone(Schedule.zone).toLocalDate()
            val day = if (clampPast && local < today) today else local
            if (days.lastOrNull()?.first != day) days.add(day to mutableListOf())
            days.last().second.add(item)
        }
        return days.map { (day, list) ->
            Day(day, if (day == today) DayKind.Today else if (day == today.plusDays(1)) DayKind.Tomorrow else DayKind.Other, list)
        }
    }

    /** Upcoming reminders in runs of the same day, in the order given (soonest first). */
    fun <T> byDay(items: List<T>, now: Long, at: (T) -> Long): List<Day<T>> = daysOf(items, at, now, clampPast = true)

    /**
     * Items in runs of the same day they are `at`, in the order given: the
     * history, by the day it closed, newest first.
     */
    fun <T> byDayOf(items: List<T>, now: Long, at: (T) -> Long): List<Day<T>> = daysOf(items, at, now, clampPast = false)
}
