package dev.kemiri.assistant.data

import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CheckinsTest {
    private val settings = CheckinSettings(
        enabled = false,
        times = listOf("13:00", "18:00"),
        window = 45,
        adaptive = true,
        evening = CheckinEvening(true, "21:30"),
        quiet = CheckinQuiet("22:30", "08:00"),
        language = "auto",
    )

    @Test
    fun readsTheOverviewTheServerSends() {
        val json = """{"settings":{"enabled":true,"times":["11:30"],"window":45,"adaptive":true,"evening":{"enabled":true,"at":"21:30"},"quiet":{"from":"22:30","to":"08:00"},"language":"ro"},
            "today":[{"id":3,"day":"2026-09-28","kind":"manual","slot":"14:47","status":"finished","reason":"manual","coversFrom":1,"sentAt":2,"sessionId":"s","answeredAt":3,"lastMessageAt":4,"finishedAt":5,"writes":["Journal/2026-09-28.md"],"error":null}],
            "upcoming":[{"kind":"evening","slot":"21:30","shift":-60,"from":10,"to":20}],"shifts":{"11:30":40}}"""
        val overview = WireJson.decodeFromString(CheckinOverview.serializer(), json)
        assertEquals("ro", overview.settings.language)
        assertEquals(listOf("Journal/2026-09-28.md"), overview.today.single().writes)
        assertEquals(-60, overview.upcoming.single().shift)
        assertEquals(mapOf("11:30" to 40), overview.shifts)
    }

    @Test
    fun patchesOnlyWhatChanged() {
        assertEquals(emptySet<String>(), Checkins.patch(settings, settings).keys)
        val patch = Checkins.patch(settings, settings.copy(enabled = true, evening = CheckinEvening(true, "22:00")))
        assertEquals(setOf("enabled", "evening"), patch.keys)
        assertEquals("true", patch["enabled"]!!.jsonPrimitive.content)
        assertEquals("22:00", patch["evening"]!!.jsonObject["at"]!!.jsonPrimitive.content)
        val times = Checkins.patch(settings, settings.copy(times = listOf("09:00", "13:00")))["times"]!!.jsonArray
        assertEquals(listOf("09:00", "13:00"), times.map { it.jsonPrimitive.content })
    }

    @Test
    fun knowsTheNight() {
        val quiet = settings.quiet
        assertTrue(Checkins.inQuiet(Checkins.minutesOf("23:00"), quiet))
        assertTrue(Checkins.inQuiet(Checkins.minutesOf("07:59"), quiet))
        assertFalse(Checkins.inQuiet(Checkins.minutesOf("08:00"), quiet))
        assertFalse(Checkins.inQuiet(Checkins.minutesOf("22:29"), quiet))
        assertTrue(Checkins.inQuiet(Checkins.minutesOf("13:30"), CheckinQuiet("13:00", "14:00")))
        assertFalse(Checkins.inQuiet(Checkins.minutesOf("03:00"), CheckinQuiet("00:00", "00:00")))
    }

    @Test
    fun movesTimesAroundMidnight() {
        assertEquals("13:40", Checkins.shifted("13:00", 40))
        assertEquals("23:30", Checkins.shifted("00:30", -60))
        assertEquals("00:20", Checkins.shifted("23:50", 30))
        assertTrue(Checkins.isTime("09:05"))
        assertFalse(Checkins.isTime("9:05"))
        assertFalse(Checkins.isTime("24:00"))
    }

    @Test
    fun suggestsANewTimeAfterTheLast() {
        assertEquals("12:00", Checkins.nextTime(emptyList()))
        assertEquals("16:00", Checkins.nextTime(listOf("13:00")))
        assertEquals("21:00", Checkins.nextTime(listOf("20:00")))
        assertEquals("22:00", Checkins.nextTime(listOf("20:00", "21:00")))
        assertNull(Checkins.nextTime(List(Checkins.MAX_TIMES) { "%02d:00".format(it + 8) }))
        assertEquals(listOf("09:00", "13:00"), Checkins.sorted(listOf("13:00", "09:00", "13:00")))
    }

    @Test
    fun recognizesACheckinsFirstMessage() {
        val text = "[Assistant check-in 7: time 13:00, Monday 2026-09-28 12:41 (Europe/Bucharest). Written by Jarvis, not by the user, who sees only a label.]\n\nIt is a check-in…"
        assertEquals(CheckinPrompt(7, "time", "13:00"), parseCheckinPrompt(text))
        assertEquals("evening", parseCheckinPrompt("[Assistant check-in 8: evening 21:30, x.]\n\nhi")?.kind)
        assertNull(parseCheckinPrompt("[Assistant check-in x: time 13:00]\n\nhi"))
        assertNull(parseCheckinPrompt("Assistant check-in 7: time 13:00"))
    }

    @Test
    fun normalizesTagsAsTheWebDoes() {
        assertEquals("check-in", Tags.normalize("  #Check In "))
        assertEquals("mașină", Tags.normalize("Mașină"))
        for (text in listOf("", "#", "-x", "a/b", "a.b")) assertNull(text, Tags.normalize(text))
        assertEquals(Tags.MAX_LENGTH, Tags.normalize("a".repeat(50))!!.length)
    }

    @Test
    fun countsTagsMostUsedFirst() {
        val chats = listOf(
            SessionSummary("a", "A", modified = 1, tags = listOf("check-in", "work")),
            SessionSummary("b", "B", modified = 2, tags = listOf("check-in")),
            SessionSummary("c", "C", modified = 3, tags = listOf("home")),
        )
        assertEquals(listOf("check-in" to 2, "home" to 1, "work" to 1), Tags.count(chats))
    }

    @Test
    fun readsTagsFromTheChatList() {
        val summary = WireJson.decodeFromString(SessionSummary.serializer(), """{"id":"x","title":"T","created":1,"modified":2,"messageCount":3,"streaming":false,"tags":["task"]}""")
        assertEquals(listOf("task"), summary.tags)
        // A server from before tags.
        assertEquals(emptyList<String>(), WireJson.decodeFromString(SessionSummary.serializer(), """{"id":"x","title":"T","modified":2}""").tags)
    }
}
