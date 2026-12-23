package dev.kemiri.assistant.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SubagentsTest {
    private val snapshot = """
        {"subagents":[
          {"id":"s1","title":"Read the docs","task":"Read the pi docs and summarize the extension API.",
           "model":"llama-swap/gemma","thinking":"medium","status":"running","startedAt":1000,
           "workingMs":1500,"turns":2,"currentTool":"read",
           "activity":["→ read docs/extensions.md","“The API binds an ExtensionAPI.”"]},
          {"id":"s2","title":"Run tests","task":"Run the suite.","model":"llama-swap/gemma",
           "thinking":"low","status":"done","startedAt":900,"endedAt":2000,"workingMs":80000,
           "turns":5,"activity":[],"result":"All green."}]}
    """

    private fun children(): List<SubagentInfo> =
        parseSubagents(WireJson.parseToJsonElement(snapshot).objOrNull!!["subagents"])

    @Test
    fun parsesTheChildrenOfASnapshot() {
        val children = children()
        assertEquals(listOf("s1", "s2"), children.map { it.id })
        assertEquals("Read the docs", children[0].title)
        assertEquals(SubagentStatus.Running, children[0].status)
        assertEquals(ThinkingLevel.Medium, children[0].thinking)
        assertEquals("read", children[0].currentTool)
        assertEquals(listOf("→ read docs/extensions.md", "“The API binds an ExtensionAPI.”"), children[0].activity)
        assertNull(children[0].endedAt)
        assertEquals(SubagentStatus.Done, children[1].status)
        assertEquals(2000L, children[1].endedAt)
        assertEquals(80_000L, children[1].workingMs)
        assertEquals("All green.", children[1].result)
    }

    @Test
    fun anEmptyOrMissingListHasNoChildren() {
        assertEquals(emptyList<SubagentInfo>(), parseSubagents(null))
        assertEquals(emptyList<SubagentInfo>(), parseSubagents(WireJson.parseToJsonElement("[]")))
    }

    @Test
    fun formatsWorkingTimeAndMarksTheChildAQuestionWaitsOn() {
        val views = subagentViews(children(), setOf("s1"))
        assertEquals(listOf("s1", "s2"), views.map { it.info.id })
        assertTrue(views[0].waiting)
        assertFalse(views[1].waiting)
        assertEquals("1.5s", views[0].workingTime)
        assertEquals("1m 20s", views[1].workingTime)
    }

    @Test
    fun leavesEveryChildUnmarkedWhenNothingWaits() {
        assertEquals(listOf(false, false), subagentViews(children()).map { it.waiting })
    }

    @Test
    fun readsTheWaitingChildFromTheChatsOpenQuestions() {
        val requests = listOf(
            UiRequest.Confirm("q1", "Run a command?", "rm", subagentId = "s1"),
            UiRequest.Confirm("q2", "Run a command?", "ls"),
            UiRequest.Select("q3", "Pick", listOf("a")),
        )
        assertEquals(setOf("s1"), waitingSubagents(requests))
    }

    @Test
    fun parsesTheChildAQuestionNamesAndItsToolCall() {
        val request = parseUiRequest(
            WireJson.parseToJsonElement(
                """{"id":"q1","method":"confirm","title":"Run a command?","message":"ls","subagentId":"s1","toolCallId":"C"}""",
            ),
        ) as UiRequest.Confirm
        assertEquals("s1", request.subagentId)
        assertEquals("C", request.toolCallId)
        assertNull((parseUiRequest(WireJson.parseToJsonElement("""{"id":"q2","method":"confirm","title":"t","message":"m"}""")) as UiRequest.Confirm).subagentId)
    }

    @Test
    fun parsesAChildsOwnTranscript() {
        val transcript = parseSubagentTranscript(
            WireJson.parseToJsonElement(
                """
                {"id":"child","title":"Read the docs","model":{"provider":"llama-swap","id":"gemma"},
                 "thinkingLevel":"medium","messages":[
                   {"role":"user","content":"do it","timestamp":1},
                   {"role":"assistant","content":[{"type":"text","text":"ok"}],"provider":"p","model":"m","usage":{},"stopReason":"stop","timestamp":2}]}
                """,
            ),
        )!!
        assertEquals("child", transcript.id)
        assertEquals(ModelRef("llama-swap", "gemma"), transcript.model)
        assertEquals(ThinkingLevel.Medium, transcript.thinkingLevel)
        assertEquals(2, transcript.messages.size)
        assertEquals("ok", (transcript.messages[1] as AssistantMessage).content.text())
    }
}
