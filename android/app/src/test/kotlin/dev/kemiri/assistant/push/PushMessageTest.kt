package dev.kemiri.assistant.push

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PushMessageTest {
    @Test fun unifiedPushRequiresDecryptionAndPreservesReminderNumbers() {
        val content = """{"tag":"reminder:7","reminder":7,"at":1790000000000}""".toByteArray()
        assertNull(decodePush(false, content))
        assertNull(decodePush(true, "broken".toByteArray()))
        val message = PushMessage.of(decodePush(true, content)!!)!!
        assertEquals(7L, message.reminder)
        assertEquals(1790000000000, message.at)
    }

    @Test fun unifiedPushCarriesGuardActionsAndTheirClearTag() {
        val guard = """{"chat":"abc","question":"req","tag":"chat:abc:q:req"}"""
        val message = PushMessage.of(decodePush(true, guard.toByteArray())!!)!!
        assertEquals("req", message.question)
        val clear = decodePush(true, """{"type":"clear","tag":"chat:abc:q:req"}""".toByteArray())!!
        assertTrue(PushMessage.isClear(clear))
        assertEquals(message.tag, clear["tag"])
    }

    @Test
    fun readsAReplyThatCanBeAnswered() {
        val message = PushMessage.of(mapOf("title" to "Check-in 13:00", "body" to "Ce-ai făcut?", "url" to "c/abc", "tag" to "chat:abc", "chat" to "abc"))
        assertEquals(PushMessage("Check-in 13:00", "Ce-ai făcut?", "c/abc", "chat:abc", "abc"), message)
    }

    @Test
    fun readsOthersWithoutAChat() {
        assertNull(PushMessage.of(mapOf("title" to "Reminder", "body" to "x", "url" to "notifications", "tag" to "reminder:1"))!!.chat)
        assertNull(PushMessage.of(mapOf("title" to "t", "chat" to " "))!!.chat)
        assertEquals("Kemiri Assistant", PushMessage.of(emptyMap())!!.title)
    }

    @Test
    fun readsAReminderThatCanBeSnoozed() {
        val message = PushMessage.of(mapOf("title" to "Cumpără lapte", "body" to "Reminder", "url" to "reminders?id=7", "tag" to "reminder:7", "reminder" to "7", "at" to "1790000000000"))!!
        assertEquals(7L, message.reminder)
        assertEquals(1790000000000L, message.at)
        assertNull(message.chat)
        assertNull(PushMessage.of(mapOf("title" to "t", "reminder" to "7"))!!.at)
        assertNull(PushMessage.of(mapOf("title" to "t", "reminder" to "x"))!!.reminder)
    }

    @Test
    fun readsAGuardQuestionThatCanBeAnswered() {
        val message = PushMessage.of(
            mapOf("title" to "Morning", "body" to "Run a command?\nIt deletes old.", "url" to "c/abc", "tag" to "chat:abc", "chat" to "abc", "question" to "q1"),
        )!!
        assertEquals("abc", message.chat)
        assertEquals("q1", message.question)
        assertNull(PushMessage.of(mapOf("title" to "t", "chat" to "abc", "question" to ""))!!.question)
    }

    @Test
    fun takesAClearForNoMessage() {
        val clear = mapOf("type" to "clear", "title" to "Check-in 13:00", "body" to "Answered on another device", "tag" to "chat:abc")
        assertTrue(PushMessage.isClear(clear))
        assertNull(PushMessage.of(clear))
        assertFalse(PushMessage.isClear(mapOf("tag" to "chat:abc")))
    }

    @Test
    fun givesEachQuestionItsOwnNotification() {
        val first = PushMessage.of(mapOf("title" to "t", "url" to "c/abc", "chat" to "abc", "question" to "q1", "tag" to "chat:abc:q:q1"))!!
        val second = PushMessage.of(mapOf("title" to "t", "url" to "c/abc", "chat" to "abc", "question" to "q2", "tag" to "chat:abc:q:q2"))!!
        assertEquals("q1", first.question)
        assertEquals("q2", second.question)
        assertTrue(first.tag != second.tag)
        assertEquals("chat:abc:q:", questionTagPrefix("abc"))
        assertTrue(isQuestionTagOf("abc", first.tag))
        // Only the chat's questions: not its reply notification, and not another chat.
        assertFalse(isQuestionTagOf("abc", chatTag("abc")))
        assertFalse(isQuestionTagOf("abc", "chat:abcd:q:q1"))
    }

    @Test
    fun showsTheReplyUnderTheMessage() {
        assertEquals("Ce-ai făcut?\n\n↳ Am alergat", Push.replyText("Ce-ai făcut?", "Am alergat"))
    }
}
