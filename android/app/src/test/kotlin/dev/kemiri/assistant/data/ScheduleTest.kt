package dev.kemiri.assistant.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/** The web's `schedule.spec.ts`, for the Kotlin port. */
class ScheduleTest {
    // The zone is configuration (the server's); these tests read Bucharest times.
    init { Schedule.configure("Europe/Bucharest") }

    private fun utc(s: String) = Instant.parse(s).toEpochMilli()

    @Test
    fun readsBucharestSummerAndWinterTime() {
        assertEquals(utc("2026-09-25T05:00:00Z"), Schedule.fromLocalTime("2026-09-25T08:00"))
        assertEquals(utc("2026-01-25T06:00:00Z"), Schedule.fromLocalTime("2026-01-25 08:00"))
    }

    @Test
    fun rejectsSkippedTimesAndMalformedText() {
        assertNull(Schedule.fromLocalTime("2026-03-29T03:30"))
        assertNull(Schedule.fromLocalTime("2026-02-30T08:00"))
        assertNull(Schedule.fromLocalTime("tomorrow 8"))
    }

    @Test
    fun roundTrips() {
        for (text in listOf("2026-10-25T02:30", "2026-10-25T05:00", "2027-06-01T23:59"))
            assertEquals(text, Schedule.toLocalTime(Schedule.fromLocalTime(text)!!))
    }

    @Test
    fun readsRelativeAndAbsoluteRunTimes() {
        // 23:30 in Bucharest on Thursday 24 September.
        val now = utc("2026-09-24T20:30:00Z")
        assertEquals(utc("2026-09-25T05:00:00Z"), Schedule.parseRunTime("tomorrow 08:00", now))
        assertEquals(utc("2026-09-24T05:05:00Z"), Schedule.parseRunTime("Today 8:05", now))
        assertEquals(now + 90 * 60_000, Schedule.parseRunTime("+90m", now))
        assertEquals(now + 2 * 3_600_000, Schedule.parseRunTime("+2h", now))
        assertEquals(utc("2026-12-31T21:00:00Z"), Schedule.parseRunTime("2026-12-31 23:00", now))
        assertNull(Schedule.parseRunTime("next week", now))
    }

    @Test
    fun firesInBucharestTime() {
        val after = Instant.parse("2026-09-25T12:00:00Z").atZone(Schedule.zone) // a Friday
        assertEquals(utc("2026-09-28T05:00:00Z"), Cron("0 8 * * 1-5").next(after)!!.toInstant().toEpochMilli())
        val runs = Cron("*/15 9 * * mon").nextRuns(3, after)
        assertEquals(listOf("09:00", "09:15", "09:30"), runs.map { "%02d:%02d".format(it.hour, it.minute) })
        // Day of month or day of week, as croner's default.
        val either = Cron("0 8 1 * sun").next(after)!!
        assertTrue(either.dayOfMonth == 27 || either.dayOfMonth == 1)
    }

    @Test
    fun explainsAWrongPattern() {
        val e = assertThrows(CronException::class.java) { Cron("61 * * * *") }
        assertTrue(e.message!!.contains("minute"))
    }
}
