package dev.kemiri.assistant.data

import org.junit.Assert.assertEquals
import org.junit.Test

class RemindersTest {
    init { Schedule.configure("Europe/Bucharest") }

    private fun at(text: String) = Schedule.fromLocalTime(text)!!

    @Test
    fun offersInAnHourThisEveningAndTomorrowMorning() {
        assertEquals(
            listOf(
                Reminders.TimePreset(Reminders.Preset.Hour, at("2026-09-28T10:05")),
                Reminders.TimePreset(Reminders.Preset.Evening, at("2026-09-28T19:00")),
                Reminders.TimePreset(Reminders.Preset.Tomorrow, at("2026-09-29T09:00")),
            ),
            Reminders.presets(at("2026-09-28T09:02")),
        )
    }

    @Test
    fun leavesThisEveningOutOnceItIsNear() {
        assertEquals(listOf(Reminders.Preset.Hour, Reminders.Preset.Tomorrow), Reminders.presets(at("2026-09-28T17:30")).map { it.id })
        assertEquals(at("2026-09-29T00:50"), Reminders.presets(at("2026-09-28T23:50")).first().at)
        // On the five minutes already, an hour on is exact.
        assertEquals(at("2026-09-28T11:00"), Reminders.presets(at("2026-09-28T10:00")).first().at)
    }

    @Test
    fun findsTomorrowAcrossAMonthAndADstChange() {
        assertEquals(at("2026-10-25T09:00"), Reminders.presets(at("2026-10-24T20:00")).last().at)
        assertEquals(at("2027-01-01T09:00"), Reminders.presets(at("2026-12-31T12:00")).last().at)
    }

    @Test
    fun headsRemindersByDayWithTodayAndTomorrow() {
        val now = at("2026-09-28T09:00")
        val times = listOf("2026-09-28T08:00", "2026-09-28T19:00", "2026-09-29T09:00", "2026-10-02T09:00", "2026-10-02T12:00").map(::at)
        val days = Reminders.byDay(times, now) { it }
        assertEquals(
            listOf(Reminders.DayKind.Today to 2, Reminders.DayKind.Tomorrow to 1, Reminders.DayKind.Other to 2),
            days.map { it.kind to it.items.size },
        )
        // One past its time but not gone off yet is today's.
        assertEquals(java.time.LocalDate.parse("2026-09-28"), days.first().day)
        assertEquals(java.time.LocalDate.parse("2026-10-02"), days.last().day)
    }

    @Test
    fun historyGroupsByTheDayItActuallyClosed() {
        val now = at("2026-09-28T09:00")
        val closed = listOf("2026-09-28T14:05", "2026-09-20T20:00", "2026-09-19T08:00").map(::at)
        val days = Reminders.byDayOf(closed, now) { it }
        assertEquals(
            listOf(java.time.LocalDate.parse("2026-09-28"), java.time.LocalDate.parse("2026-09-20"), java.time.LocalDate.parse("2026-09-19")),
            days.map { it.day },
        )
        // Upcoming, by contrast, folds a missed one into today.
        assertEquals(listOf(java.time.LocalDate.parse("2026-09-28")), Reminders.byDay(closed, now) { it }.map { it.day })
    }
}
