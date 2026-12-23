package dev.kemiri.assistant.phone

import android.app.Notification
import android.service.notification.NotificationListenerService
import dev.kemiri.assistant.data.WireJson
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationEventsTest {
    private val own = "dev.kemiri.assistant"

    private fun snapshot(
        packageName: String = "com.whatsapp",
        category: String? = null,
        ongoing: Boolean = false,
        groupSummary: Boolean = false,
        title: String? = "Ana",
        text: String? = "dinner at 8?",
        bigText: String? = null,
        messages: List<Message> = emptyList(),
    ) = Snapshot("0|$packageName|1|null|10", packageName, "WhatsApp", 1_000, category, "chats", ongoing, groupSummary, title, text, bigText, null, messages)

    @Test
    fun sendsWhatSomeoneSaid() {
        assertTrue(shouldSend(snapshot(), own))
        assertTrue(shouldSend(snapshot(category = Notification.CATEGORY_MESSAGE), own))
        assertTrue(shouldSend(snapshot(category = Notification.CATEGORY_EMAIL, title = null, text = null, bigText = "mail"), own))
        assertTrue(shouldSend(snapshot(title = null, text = null, messages = listOf(Message("Ana", "hi", 1))), own))
    }

    @Test
    fun skipsAssistantOngoingSummariesAndEmptyOnes() {
        assertFalse(shouldSend(snapshot(packageName = own), own))
        assertFalse(shouldSend(snapshot(packageName = "android"), own))
        assertFalse(shouldSend(snapshot(packageName = "com.android.systemui"), own))
        assertTrue(shouldSend(snapshot(packageName = "com.android.messaging"), own))
        assertFalse(shouldSend(snapshot(ongoing = true), own))
        assertFalse(shouldSend(snapshot(groupSummary = true), own))
        assertFalse(shouldSend(snapshot(title = " ", text = null), own))
        for (category in listOf(
            Notification.CATEGORY_TRANSPORT, Notification.CATEGORY_PROGRESS, Notification.CATEGORY_NAVIGATION,
            Notification.CATEGORY_SERVICE, Notification.CATEGORY_STOPWATCH, Notification.CATEGORY_LOCATION_SHARING,
            Notification.CATEGORY_SYSTEM,
        )) assertFalse(category, shouldSend(snapshot(category = category), own))
    }

    @Test
    fun keepsTheExpandedTextOnlyWhenItSaysMore() {
        assertNull(snapshot(text = "same", bigText = "same").toEvent().bigText)
        assertEquals("the whole mail", snapshot(text = "short", bigText = "the whole mail").toEvent().bigText)
    }

    @Test
    fun keepsWithinTheServersLimits() {
        val long = "x".repeat(30_000)
        val event = snapshot(title = long, text = long, messages = List(250) { Message("A".repeat(600), "m$it", it.toLong()) } + Message(null, " ", 0)).toEvent()
        assertEquals(1000, event.title!!.length)
        assertEquals(20_000, event.text!!.length)
        assertEquals(200, event.messages!!.size)
        assertEquals("m249", event.messages.last().text)
        assertEquals(500, event.messages.first().sender!!.length)
    }

    @Test
    fun leavesOutEmptyFieldsAndMessages() {
        val event = snapshot(title = "", text = "x").toEvent()
        assertNull(event.title)
        assertNull(event.messages)
    }

    /** The JSON the server's `NotificationEvent` (valibot) takes. */
    @Test
    fun encodesAsTheServerReadsIt() {
        val posted = WireJson.encodeToJsonElement(NotificationEvent.serializer(), snapshot(messages = listOf(Message("Ana", "hi", 5))).toEvent()).jsonObject
        assertEquals("posted", posted.str("type"))
        assertEquals("com.whatsapp", posted.str("package"))
        assertEquals("WhatsApp", posted.str("app"))
        assertEquals(1000L, posted["postedAt"]!!.jsonPrimitive.content.toLong())
        assertEquals("hi", posted["messages"]!!.jsonArray[0].jsonObject.str("text"))
        assertFalse("nulls are left out", "bigText" in posted)
        assertFalse("packageName" in posted)

        val removed = WireJson.encodeToJsonElement(NotificationEvent.serializer(), Removed("k", 7, "opened")).jsonObject
        assertEquals(mapOf("type" to "removed", "key" to "k", "at" to "7", "removal" to "opened"), removed.mapValues { it.value.jsonPrimitive.content })
    }

    @Test
    fun namesHowANotificationLeft() {
        assertEquals("opened", removalOf(NotificationListenerService.REASON_CLICK))
        assertEquals("dismissed", removalOf(NotificationListenerService.REASON_CANCEL))
        assertEquals("dismissed", removalOf(NotificationListenerService.REASON_CANCEL_ALL))
        assertEquals("dismissed", removalOf(NotificationListenerService.REASON_GROUP_SUMMARY_CANCELED))
        assertEquals("app", removalOf(NotificationListenerService.REASON_APP_CANCEL))
        assertEquals("app", removalOf(NotificationListenerService.REASON_TIMEOUT))
        assertEquals("other", removalOf(NotificationListenerService.REASON_SNOOZED))
        assertEquals("other", removalOf(-1))
    }

    private fun JsonObject.str(key: String) = this[key]!!.jsonPrimitive.content
}
