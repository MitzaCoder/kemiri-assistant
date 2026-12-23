package dev.kemiri.assistant.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class GuardTest {
    private fun request(json: String) = parseUiRequest(WireJson.parseToJsonElement(json))

    @Test
    fun readsTheGuardsQuestion() {
        val confirm = request(
            """
            {"id":"q1","method":"confirm","title":"Run a command?","message":"It makes a file.\n\n• …",
             "check":{"tool":"bash","action":"touch pwned","explanation":"It makes a file.",
               "reasons":[{"code":"deletes"},{"code":"checker","text":"Nobody asked."},{"text":"no code"}],
               "sources":["phone.sms"],"scope":["touch"],"skipsAt":1790000000000},
             "toolCallId":"C/2"}
            """,
        ) as UiRequest.Confirm
        assertEquals("C/2", confirm.toolCallId)
        assertEquals(
            GuardCheck(
                tool = "bash",
                action = "touch pwned",
                explanation = "It makes a file.",
                reasons = listOf(GuardReason("deletes", null), GuardReason("checker", "Nobody asked.")),
                sources = listOf("phone.sms"),
                scope = listOf("touch"),
                skipsAt = 1790000000000,
            ),
            confirm.check,
        )
    }

    @Test
    fun keepsPlainConfirmationsAndAChecksMissingParts() {
        val plain = request("""{"id":"q2","method":"confirm","title":"Sure?","message":"Really?"}""") as UiRequest.Confirm
        assertNull(plain.check)
        assertNull(plain.toolCallId)
        val bare = request(
            """{"id":"q3","method":"confirm","title":"t","message":"m","check":{"tool":"write","action":"a.md","reasons":[],"sources":[],"scope":[]}}""",
        ) as UiRequest.Confirm
        assertEquals(GuardCheck("write", "a.md", null, emptyList(), emptyList(), null, null), bare.check)
    }

    @Test
    fun readsTheCheckersNoteOnAResult() {
        val details = WireJson.parseToJsonElement("""{"untrusted":["web.page"],"guard":{"explanation":"Lists files.","asked":true}}""")
        assertEquals("Lists files." to true, guardNoteOf(details))
        assertEquals("Lists files." to false, guardNoteOf(WireJson.parseToJsonElement("""{"guard":{"explanation":"Lists files."}}""")))
        assertNull(guardNoteOf(WireJson.parseToJsonElement("""{"guard":{"explanation":""}}""")))
        assertNull(guardNoteOf(null))
    }
}
