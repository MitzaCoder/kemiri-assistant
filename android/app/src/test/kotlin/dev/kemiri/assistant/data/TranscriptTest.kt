package dev.kemiri.assistant.data

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TranscriptTest {
    private fun parse(json: String) = parseMessage(WireJson.parseToJsonElement(json))

    private val session = listOf(
        """{"role":"system","content":"base prompt","timestamp":1}""",
        """{"role":"user","content":[{"type":"text","text":"Weather?"}],"timestamp":2}""",
        """{"role":"assistant","content":[{"type":"thinking","thinking":"hm"},{"type":"toolCall","id":"c1","name":"bash","arguments":{"command":"vremea now Sinaia\nexit"}}],"provider":"llama-swap","model":"qwen","usage":{"input":10,"output":5,"cacheRead":2,"cost":{"total":0}},"stopReason":"toolUse","timestamp":3}""",
        """{"role":"toolResult","toolCallId":"c1","toolName":"bash","content":[{"type":"text","text":"ok"}],"details":{"widgets":[{"type":"weather.now","place":"Sinaia"},{"type":"nope"}]},"isError":false,"timestamp":4}""",
        """{"role":"assistant","content":[{"type":"text","text":"Sunny."}],"provider":"llama-swap","model":"qwen","usage":{},"stopReason":"stop","timestamp":5,"endedAt":9}""",
        """{"role":"toolResult","toolCallId":"elsewhere","toolName":"read","content":"orphan","isError":true,"timestamp":6}""",
        """{"role":"compactionSummary","summary":"…","tokensBefore":12000,"timestamp":7}""",
        """{"role":"someExtension","timestamp":8,"extra":true}""",
    ).map(::parse)

    @Test
    fun parsesEveryRole() {
        assertTrue(session[0] is SystemMessage)
        val assistant = session[2] as AssistantMessage
        assertEquals(12, assistant.usage.input + assistant.usage.cacheRead)
        assertEquals("bash", (assistant.content[1] as ToolCall).name)
        assertEquals(listOf(TextContent("orphan")), (session[5] as ToolResultMessage).content)
        assertEquals(9L, (session[4] as AssistantMessage).endedAt)
        assertTrue(session[7] is UnknownMessage)
    }

    @Test
    fun groupsAssistantMessagesIntoTurns() {
        val items = buildTranscript(session, null)
        assertEquals(
            listOf("User", "Turn", "OrphanResult", "Summary", "Unknown"),
            items.map { it::class.simpleName },
        )
        val turn = items[1] as TranscriptItem.Turn
        assertEquals(2, turn.messages.size)
        assertEquals(false, turn.streaming)
    }

    @Test
    fun keepsTheTurnKeyWhenTheStreamingMessageFinishes() {
        val base = session.take(2)
        val streaming = session[4] as AssistantMessage
        val live = buildTranscript(base, streaming).last() as TranscriptItem.Turn
        val done = buildTranscript(base + streaming, null).last() as TranscriptItem.Turn
        assertTrue(live.streaming)
        assertEquals(live.key, done.key)
    }

    @Test
    fun findsWidgetsOnResults() {
        val result = toolResults(session)["c1"]
        assertNotNull(result)
        assertEquals(listOf("weather.now"), widgetsOf(result!!.details).map { it["type"].jsonString() })
    }

    @Test
    fun summarizesToolCalls() {
        val cwd = "/home/me/agent/workspace"
        val args = buildJsonObject { put("path", "$cwd/notes/a.md"); put("offset", 10); put("limit", 5) }
        assertEquals("notes/a.md:10–14", toolSummary("read", args, cwd))
        assertEquals("~/x.txt", shortPath("/home/me/x.txt", cwd))
        assertEquals("vremea now Sinaia", toolSummary("bash", buildJsonObject { put("command", "vremea now Sinaia\nexit") }, cwd))
        assertEquals("rust", langFromPath("src/main.rs"))
        assertEquals("body" to "Showing lines 1-2 of 9", splitNotice("body\n\n[Showing lines 1-2 of 9]"))
    }

    @Test
    fun recognizesTaskRunsAndSkills() {
        val run = parseTaskRun("[Scheduled task \"Check\" (id 131de982-511a-4a99-bc10-984725a23a2d), scheduled for x.]\n\n## Steps")
        assertEquals("Check", run?.title)
        assertEquals("## Steps", run?.prompt)
        assertNull(parseTaskRun("[Scheduled task \"x\"] hello"))
        val skill = parseSkillBlock("<skill name=\"vremea\" location=\"/s\">\nbody\n</skill>\n\nWeather?")
        assertEquals("vremea", skill?.name)
        assertEquals("Weather?", skill?.userMessage)
    }

    @Test
    fun formatsDurations() {
        assertEquals("0.8s", duration(800))
        assertEquals("12s", duration(12_000))
        assertEquals("3m 05s", duration(185_000))
        assertEquals("1h 02m", duration(3_720_000))
    }
}
