package dev.kemiri.assistant.ui.phone

import dev.kemiri.assistant.data.NotificationList
import dev.kemiri.assistant.data.PhoneDevice
import dev.kemiri.assistant.data.PhoneNotification
import dev.kemiri.assistant.data.NotificationApp
import dev.kemiri.assistant.data.Reminder
import dev.kemiri.assistant.data.ReminderSource
import dev.kemiri.assistant.data.WireJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId

class PhoneNotificationsScreenTest {
    private val zone = ZoneId.of("Europe/Bucharest")

    private fun at(text: String) = LocalDateTime.parse(text).atZone(zone).toInstant().toEpochMilli()

    private fun n(id: Long, postedAt: Long = 0, conversation: String? = null, sender: String? = null, title: String? = null) =
        PhoneNotification(id, "WhatsApp", "com.whatsapp", conversation, sender, title, "x", postedAt)

    @Test
    fun groupsRunsOfTheSameLocalDay() {
        val items = listOf(n(1, at("2026-09-27T00:30")), n(2, at("2026-09-26T23:59")), n(3, at("2026-09-26T08:00")), n(4, at("2026-09-24T12:00")))
        val days = byDay(items, zone)
        assertEquals(listOf(LocalDate.of(2026, 9, 27), LocalDate.of(2026, 9, 26), LocalDate.of(2026, 9, 24)), days.map { it.first })
        assertEquals(listOf(listOf(1L), listOf(2L, 3L), listOf(4L)), days.map { d -> d.second.map { it.id } })
        assertEquals(emptyList<Any>(), byDay(emptyList(), zone))
    }

    @Test
    fun namesWhoItIsFrom() {
        assertEquals("Ion · Familia", whoOf(n(1, conversation = "Familia", sender = "Ion")))
        assertEquals("Ana", whoOf(n(1, conversation = "Ana", sender = "Ana")))
        assertEquals("Coletul tău", whoOf(n(1, title = "Coletul tău")))
        assertEquals("WhatsApp", whoOf(n(1)))
    }

    private fun from(id: Long, app: String, conversation: String? = null, sender: String? = null, title: String? = null) =
        PhoneNotification(id, app, "com.${app.lowercase()}", conversation, sender, title, "x", 0)

    @Test
    fun groupsNeighboursFromTheSameApp() {
        val items = listOf(from(9, "WhatsApp"), from(8, "WhatsApp"), from(7, "Gmail"), from(6, "WhatsApp"), from(5, "WhatsApp"))
        val groups = groupsOf(items, byConversation = false)
        assertEquals(listOf("WhatsApp" to 2, "Gmail" to 1, "WhatsApp" to 2), groups.map { it.title to it.items.size })
        assertEquals(items, groups.flatMap { it.items })
        // Named by the oldest, which stays as newer ones come.
        assertEquals(listOf(8L, 7L, 5L), groups.map { it.id })
        assertEquals(8L, groupsOf(listOf(from(10, "WhatsApp")) + items, byConversation = false).first().id)
        assertEquals(emptyList<NotificationGroup>(), groupsOf(emptyList(), byConversation = false))
    }

    @Test
    fun groupsByConversationWithinOneApp() {
        val items = listOf(
            from(6, "WhatsApp", conversation = "Mama", sender = "Mama"),
            from(5, "WhatsApp", conversation = "Mama", sender = "Mama"),
            from(4, "WhatsApp", conversation = "Echipa", sender = "Radu"),
            from(3, "Gmail", title = "Factura"),
            from(2, "Gmail", title = "Factura"),
            from(1, "Gmail"),
        )
        assertEquals(
            listOf("Mama" to 2, "Echipa" to 1, "Factura" to 2, "Gmail" to 1),
            groupsOf(items, byConversation = true).map { it.title to it.items.size },
        )
    }

    private fun reminder(id: Long, text: String, vararg notifications: Long) =
        Reminder(id, text, 0, "set", "user", 0, notifications = notifications.map { ReminderSource(it, "WhatsApp", "com.whatsapp", postedAt = 0) })

    @Test
    fun linksNotificationsToTheirSoonestReminder() {
        val reminders = listOf(reminder(2, "Pâine", 10), reminder(1, "Lapte", 10, 11))
        assertEquals(mapOf(10L to "Pâine", 11L to "Lapte"), remindersOf(reminders).mapValues { it.value.text })
    }

    @Test
    fun readsTheListWithOrWithoutItsReminders() {
        val body = """{"notifications":[],"apps":[],"devices":[],"reminders":[{"id":1,"text":"Lapte","at":5,"status":"suggested",
            "by":"triage","createdAt":1,"closedAt":null,"notifications":[{"id":3,"app":"WhatsApp","package":"com.whatsapp",
            "postedAt":1,"kept":true}],"chat":null,"suspect":false}]}"""
        val list = WireJson.decodeFromString(NotificationList.serializer(), body)
        assertEquals(listOf(3L), list.reminders.single().notifications.map { it.id })
        val old = """{"notifications":[],"apps":[]}"""
        assertEquals(emptyList<Reminder>(), WireJson.decodeFromString(NotificationList.serializer(), old).reminders)
    }

    @Test
    fun knowsWhereEachDayIsInTheList() {
        val list = NotificationList(
            listOf(n(2, at("2026-09-28T10:00")), n(1, at("2026-09-27T10:00"))),
            listOf(NotificationApp("WhatsApp", "com.whatsapp", 2), NotificationApp("Gmail", "com.google.android.gm", 1)),
        )
        assertEquals(
            listOf("warning-0", "filter", "apps", "day-2026-09-28", "list-2026-09-28", "day-2026-09-27", "list-2026-09-27"),
            keysOf(list, listOf(DeviceWarning("disconnected", 0)), zone),
        )
        assertEquals(emptyList<String>(), keysOf(NotificationList(emptyList(), emptyList()), emptyList(), zone))
    }

    @Test
    fun warnsAboutPhonesThatWentQuietOrLostAccess() {
        val now = 1_000_000_000L
        // Connected and recent: nothing.
        assertNull(deviceWarning(PhoneDevice("a", now - 1_000, "connected", now - 2_000), now))
        // Turned off, or too old to say: nothing.
        assertNull(deviceWarning(PhoneDevice("a", now - QUIET_MS * 2, "off", now), now))
        assertNull(deviceWarning(PhoneDevice("a", now - QUIET_MS * 2), now))
        // Stopped, or lost access: since the change.
        assertEquals(DeviceWarning("disconnected", now - 5_000), deviceWarning(PhoneDevice("a", now, "disconnected", now - 5_000), now))
        assertEquals(DeviceWarning("no-access", now - 5_000), deviceWarning(PhoneDevice("a", now, "no-access", now - 5_000), now))
        // Connected, but nothing for over an hour: quiet since it last sent.
        assertEquals(DeviceWarning("quiet", now - QUIET_MS - 1), deviceWarning(PhoneDevice("a", now - QUIET_MS - 1, "connected"), now))
    }
}
