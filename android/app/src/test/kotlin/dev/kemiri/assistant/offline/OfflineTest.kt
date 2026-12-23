package dev.kemiri.assistant.offline

import dev.kemiri.assistant.data.PhoneDevice
import dev.kemiri.assistant.data.PhoneNotification
import dev.kemiri.assistant.data.Reminder
import dev.kemiri.assistant.data.ReminderChat
import dev.kemiri.assistant.data.ReminderSource
import dev.kemiri.assistant.data.SessionSummary
import dev.kemiri.assistant.data.WireJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

private const val NOW = 1_790_000_000_000L
private const val HOUR = 60 * 60_000L
private const val DAY = 24 * 60 * 60_000L
private const val A = "0123456789abcdef0123456789abcdef"
private const val B = "fedcba9876543210fedcba9876543210"

class OfflineStoreTest {
    private fun store() = OfflineStore(File(Files.createTempDirectory("offline").toFile(), "server"))

    @Test
    fun keepsRepliesReadAloudUntilTheirChatGoes() {
        val store = store()
        assertTrue(store.speechKept().isEmpty())
        store.putSpeech("chat-1", 1_790_000_000_123, byteArrayOf(1, 2, 3))
        store.putSpeech("chat-2", 5, byteArrayOf(4))
        assertEquals(setOf("chat-1/1790000000123", "chat-2/5"), store.speechKept())
        assertEquals(3L, store.speechFile("chat-1", 1_790_000_000_123)?.length())
        store.dropChat("chat-1")
        assertEquals(setOf("chat-2/5"), store.speechKept())
        // Nothing with a path in it.
        assertNull(store.speechFile("../chat", 1))
        assertNull(store.speechFile("chat", -1))
    }

    @Test
    fun keepsDatasetsAsTheServerSentThem() {
        val store = store()
        assertNull(store.dataset("reminders"))
        val data = WireJson.parseToJsonElement("""{"reminders":[{"id":1}]}""")
        store.putDataset("reminders", KeptDataset("v1", data, NOW))
        assertEquals(KeptDataset("v1", data, NOW), OfflineStore(store.dir).dataset("reminders"))
    }

    @Test
    fun keepsChatCopiesWithTheirRevisionAndWhenOpened() {
        val store = store()
        store.opened("c1", NOW)
        assertEquals(KeptChat(openedAt = NOW), store.chats()["c1"])
        assertNull(store.transcript("c1"))
        store.putTranscript("c1", "10-1", """{"id":"c1"}""", listOf(A), NOW + 1)
        assertEquals(KeptChat("10-1", NOW + 1, NOW, listOf(A)), store.chats()["c1"])
        assertEquals("""{"id":"c1"}""", store.transcript("c1"))
        store.dropChat("c1")
        assertTrue(store.chats().isEmpty())
        assertNull(store.transcript("c1"))
    }

    @Test
    fun takesNoNameThatWouldLeaveItsDirectory() {
        val store = store()
        store.putTranscript("../escape", "r", "{}", emptyList(), NOW)
        store.putMedia("../../x", byteArrayOf(1))
        assertTrue(store.chats().isEmpty())
        assertFalse(File(store.dir.parentFile, "escape.json").exists())
        assertNull(store.mediaFile("../../x"))
    }

    @Test
    fun keepsMediaByIdUntilDropped() {
        val store = store()
        store.putMedia(A, byteArrayOf(1, 2, 3))
        assertTrue(store.hasMedia(A))
        assertFalse(store.hasMedia(B))
        assertEquals(setOf(A), store.mediaIds())
        store.dropMedia(A)
        assertEquals(emptySet<String>(), store.mediaIds())
    }
}

class PlanTest {
    private fun chat(id: String, modified: Long, revision: String = "r-$id") = SessionSummary(id, id, modified = modified, revision = revision)

    @Test
    fun keepsTheLastMonthsChatsAndOlderOnesOpenedHere() {
        val chats = listOf(chat("new", NOW - DAY), chat("old", NOW - 40 * DAY), chat("reopened", NOW - 90 * DAY))
        val kept = mapOf("reopened" to KeptChat(openedAt = NOW - 2 * DAY), "old" to KeptChat(openedAt = NOW - 31 * DAY))
        assertEquals(setOf("new", "reopened"), chatsToKeep(chats, kept, NOW))
        // A chat gone from the server is not kept, however lately it was opened.
        assertEquals(emptySet<String>(), chatsToKeep(emptyList(), mapOf("gone" to KeptChat(openedAt = NOW)), NOW))
    }

    @Test
    fun fetchesTheCopiesMissingOrOlderThanTheList_TheLastChangedFirst() {
        val chats = listOf(chat("a", NOW - 3 * DAY), chat("b", NOW - DAY), chat("c", NOW - 2 * DAY), chat("d", NOW))
        val kept = mapOf("a" to KeptChat("r-a"), "b" to KeptChat("old"), "c" to KeptChat(openedAt = NOW))
        assertEquals(listOf("b", "c"), chatsToFetch(chats, setOf("a", "b", "c"), kept))
    }

    @Test
    fun findsTheMediaImagesAndCardsName() {
        val copy = WireJson.parseToJsonElement(
            """{"messages":[
                {"role":"user","content":[{"type":"text","text":"$B"},{"type":"image","mimeType":"image/png","data":"","media":"$A"}]},
                {"role":"toolResult","details":{"widgets":[{"type":"train.ticket","pdf":{"media":"$B","mime":"application/pdf","name":"bilet.pdf"}}]}},
                {"role":"toolResult","details":{"widgets":[{"type":"x","media":"not-an-id","mime":"image/png"}]}}
            ]}""",
        )
        assertEquals(setOf(A, B), mediaIn(copy))
    }

    private fun n(id: Long, postedAt: Long, text: String = "t$id") = PhoneNotification(id, "WhatsApp", "com.whatsapp", text = text, postedAt = postedAt)

    @Test
    fun mergesWhatChangedIntoTheNotificationsKept() {
        val kept = listOf(n(1, NOW - DAY), n(2, NOW - 2 * DAY), n(3, NOW - 31 * DAY))
        val merged = mergeNotifications(kept, listOf(n(2, NOW - 2 * DAY, "removed now"), n(4, NOW)), full = false, NOW)
        assertEquals(listOf(4L, 1L, 2L), merged.map { it.id })
        assertEquals("removed now", merged.last().text)
        // A full list replaces what was kept.
        assertEquals(listOf(4L), mergeNotifications(kept, listOf(n(4, NOW)), full = true, NOW).map { it.id })
    }

    private fun reminder(id: Long, text: String, status: String, at: Long = NOW, closedAt: Long? = null) =
        Reminder(id, text, at, status, "user", createdAt = NOW, closedAt = closedAt)

    @Test
    fun mergesWhatChangedIntoTheRemindersKept_DeletedIdsGoFirst() {
        val kept = listOf(
            reminder(1, "Lapte", "set"),
            reminder(2, "Pâine", "fired", closedAt = NOW - DAY),
        )
        val merged = mergeReminders(
            kept,
            listOf(reminder(2, "Pâine", "done", closedAt = NOW), reminder(3, "Apă", "suggested")),
            listOf(1L),
            full = false,
        )
        assertEquals(listOf(3L, 2L), merged.map { it.id })
        // A full snapshot replaces what was kept.
        assertEquals(listOf(9L), mergeReminders(kept, listOf(reminder(9, "Nou", "set")), emptyList(), full = true).map { it.id })
    }

    @Test
    fun keepsEveryPendingReminderAndOnlyTheNewestHistory() {
        val all = (0 until 3).map { reminder(100L + it, "Deschis $it", "suggested", at = NOW + (3 - it) * HOUR) } +
            (0 until MAX_HISTORY + 5).map { reminder((it + 1).toLong(), "Istoric $it", "fired", closedAt = NOW + it) }
        val capped = capReminders(all)
        assertEquals(listOf(102L, 101L, 100L), capped.filter { it.suggested }.map { it.id })
        assertEquals(3 + MAX_HISTORY, capped.size)
        assertEquals((0 until MAX_HISTORY).map { MAX_HISTORY + 5L - it }, capped.filter { it.past }.map { it.id })
    }
}

class RingTest {
    private fun reminder(id: Long, status: String, at: Long) = Reminder(id, "r$id", at, status, "user", createdAt = NOW)

    @Test
    fun ringsRemindersSetAtTheirTime_OrNowWhenJustPast_OnceEach() {
        val all = listOf(
            reminder(1, "set", NOW + DAY),
            reminder(2, "set", NOW - 60_000),
            reminder(3, "set", NOW - LATE_RING_MS - 1),
            reminder(4, "suggested", NOW + DAY),
            reminder(5, "done", NOW + DAY),
            reminder(6, "set", NOW + 2 * DAY),
        )
        val rings = remindersToRing(all, setOf(ringKey(6, NOW + 2 * DAY)), NOW)
        assertEquals(listOf(1L to NOW + DAY, 2L to NOW), rings.map { it.first.id to it.second })
        // Snoozed to another time, it rings again.
        assertEquals(listOf(6L), remindersToRing(listOf(reminder(6, "set", NOW + 3 * DAY)), setOf(ringKey(6, NOW + 2 * DAY)), NOW).map { it.first.id })
    }

    @Test
    fun forgetsWhatRangMoreThanTwoDaysAgo() {
        val shown = setOf(ringKey(1, NOW - 3 * DAY), ringKey(2, NOW - DAY), ringKey(3, NOW + DAY), "bad")
        assertEquals(setOf(ringKey(2, NOW - DAY), ringKey(3, NOW + DAY)), recentRings(shown, NOW))
    }

    @Test
    fun saysWhereAReminderCameFrom_AsTheServerDoes() {
        val mama = ReminderSource(9, "WhatsApp", "com.whatsapp", sender = "Mama", postedAt = NOW)
        val app = ReminderSource(10, "Revolut", "com.revolut", postedAt = NOW)
        assertEquals("WhatsApp · Mama", fromOf(reminder(1, "set", NOW).copy(notifications = listOf(mama))))
        assertEquals("Revolut", fromOf(reminder(1, "set", NOW).copy(notifications = listOf(app))))
        assertEquals("Sănătate", fromOf(reminder(1, "set", NOW).copy(chat = ReminderChat("c", "Sănătate"))))
        assertNull(fromOf(reminder(1, "set", NOW)))
    }
}

class ViewsTest {
    private fun reminder(
        id: Long,
        text: String,
        status: String,
        at: Long = NOW,
        closedAt: Long? = null,
        notifications: List<ReminderSource> = emptyList(),
        chat: ReminderChat? = null,
    ) = Reminder(id, text, at, status, "user", createdAt = NOW, closedAt = closedAt, notifications = notifications, chat = chat)

    private val mama = ReminderSource(9, "WhatsApp", "com.whatsapp", sender = "Mama", text = "Nu uita pâinea", postedAt = NOW)

    private val reminders = listOf(
        reminder(1, "Cumpără lapte", "set", at = NOW + 2 * DAY),
        reminder(2, "Sună la bancă", "suggested", at = NOW + DAY),
        reminder(3, "Mâncare pentru pisică", "set", at = NOW + DAY),
        reminder(4, "Plătește factura", "done", closedAt = NOW - DAY),
        reminder(5, "Du gunoiul", "fired", closedAt = NOW - 2 * DAY, notifications = listOf(mama)),
        reminder(6, "Programare", "dismissed", closedAt = NOW - 3 * DAY, chat = ReminderChat("c", "Sănătate")),
    )

    @Test
    fun listsRemindersAsTheServerDoes() {
        val list = reminderList(reminders, null, 2)
        assertEquals(listOf(2L), list.suggested.map { it.id })
        assertEquals(listOf(3L, 1L), list.upcoming.map { it.id })
        assertEquals(listOf(4L, 5L), list.history.map { it.id })
        assertEquals(3, list.historyCount)
    }

    @Test
    fun searchesRemindersWithoutDiacritics_InTheirNotificationsAndChat() {
        assertEquals(listOf(3L), reminderList(reminders, "mancare", 50).upcoming.map { it.id })
        assertEquals(listOf(5L), reminderList(reminders, "painea mama", 50).history.map { it.id })
        assertEquals(listOf(6L), reminderList(reminders, "SANATATE", 50).history.map { it.id })
        assertEquals(0, reminderList(reminders, "lapte bancă", 50).let { it.upcoming.size + it.suggested.size })
    }

    @Test
    fun countsTheSuggestionsWaiting() {
        assertEquals(1, suggestionsWaiting(reminders))
        assertEquals(0, suggestionsWaiting(null))
    }

    @Test
    fun listsNotificationsNewestFirst_NarrowedByAppAndWords_WithTheirReminders() {
        val all = listOf(
            PhoneNotification(9, "WhatsApp", "com.whatsapp", sender = "Mama", text = "Nu uita pâinea", postedAt = NOW - 1000),
            PhoneNotification(10, "WhatsApp", "com.whatsapp", sender = "Ana", text = "Vii?", postedAt = NOW),
            PhoneNotification(11, "FAN Courier", "ro.fancourier", title = "Coletul tău", text = "Livrat", postedAt = NOW - 500),
        )
        val pending = reminders + reminder(7, "Pâine", "set", at = NOW + DAY, notifications = listOf(mama))
        val list = notificationList(all, pending, null, null, 50)
        assertEquals(listOf(10L, 11L, 9L), list.notifications.map { it.id })
        assertEquals(listOf("com.whatsapp" to 2, "ro.fancourier" to 1), list.apps.map { it.packageName to it.count })
        // Only those to come: the fired one about the same notification is history.
        assertEquals(listOf(7L), list.reminders.map { it.id })
        assertEquals(listOf(11L), notificationList(all, pending, "ro.fancourier", null, 50).notifications.map { it.id })
        assertEquals(listOf(9L), notificationList(all, pending, null, "PAINEA", 50).notifications.map { it.id })
        assertEquals(listOf(10L), notificationList(all, pending, null, null, 1).notifications.map { it.id })
        assertTrue(notificationList(all, pending, null, null, 1).reminders.isEmpty())
        // The phones that send them come through too, for the screen's warnings.
        val devices = listOf(PhoneDevice("pixel", NOW, "connected", NOW))
        assertEquals(devices, notificationList(all, pending, null, null, 50, devices).devices)
    }

    @Test
    fun readsWhatAChatSaysFromItsCopy() {
        val copy = """{"messages":[
            {"role":"user","content":"Unde e cea mai ieftină benzină?"},
            {"role":"assistant","content":[{"type":"thinking","thinking":"secret"},{"type":"text","text":"La Rompetrol, 7,20 lei."}]},
            {"role":"toolResult","content":[{"type":"text","text":"tool output"}]}
        ]}"""
        assertEquals("Unde e cea mai ieftină benzină?\nLa Rompetrol, 7,20 lei.", searchText(copy))
        assertEquals("", searchText("not json"))
    }

    @Test
    fun findsChatsByNameOrWhatTheySay_WithTheLine() {
        val chats = listOf(
            SessionSummary("a", "Benzină ieftină", modified = NOW),
            SessionSummary("b", "Vremea", modified = NOW - 1),
            SessionSummary("c", "Altceva", modified = NOW - 2),
        )
        val texts = mapOf("b" to "Mâine plouă la Sinaia.\nIa umbrela.", "c" to "Nimic")
        assertEquals(listOf(ChatHit(chats[0], null)), searchChats(chats, texts, "benzina"))
        assertEquals(listOf(ChatHit(chats[1], "Ia umbrela.")), searchChats(chats, texts, "UMBRELA"))
        // Every word, in the name or the copy.
        assertEquals(listOf("b"), searchChats(chats, texts, "vremea sinaia").map { it.chat.id })
        assertTrue(searchChats(chats, texts, "  ").isEmpty())
    }
}
