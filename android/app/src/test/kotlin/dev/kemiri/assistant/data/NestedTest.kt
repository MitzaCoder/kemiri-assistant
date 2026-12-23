package dev.kemiri.assistant.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class NestedTest {
    private val cwd = "/home/me"

    private fun record(json: String) = parseNestedToolCalls(WireJson.parseToJsonElement(json))

    @Test
    fun parsesAFinishedScriptsRecord() {
        val result = parseMessage(
            WireJson.parseToJsonElement(
                """
                {"role":"toolResult","toolCallId":"C","toolName":"codemode","content":[{"type":"text","text":"done"}],
                 "nestedCalls":{"calls":[
                   {"id":"C/1","name":"read","arguments":{"path":"/home/me/notes/a.md"},"status":"ok","durationMs":12},
                   {"id":"C/1/1","name":"grep","argumentsBytes":900,"status":"error","error":"boom","durationMs":34},
                   {"id":"C/2","name":"bash","status":"unfinished"}],
                  "complete":false},"isError":false,"timestamp":4}
                """,
            ),
        ) as ToolResultMessage
        val nested = result.nestedCalls!!
        assertEquals(false, nested.complete)
        assertEquals(listOf("C/1", "C/1/1", "C/2"), nested.calls.map { it.id })
        assertEquals(900L, nested.calls[1].argumentsBytes)
        assertNull(nested.calls[1].arguments)
        assertEquals("boom", nested.calls[1].error)
    }

    @Test
    fun buildsFinishedRowsWithDepthAndStatus() {
        val nested = record(
            """
            {"calls":[
              {"id":"C/1","name":"read","arguments":{"path":"/home/me/notes/a.md"},"status":"ok","durationMs":12},
              {"id":"C/1/1","name":"grep","argumentsBytes":900,"status":"error","error":"boom","durationMs":34},
              {"id":"C/2","name":"bash","status":"unfinished"},
              {"id":"D/1","name":"read","arguments":{},"status":"ok"}],
             "complete":true}
            """,
        )
        val views = historyNestedCalls(nested, "C", cwd)
        assertEquals(listOf("C/1", "C/1/1", "C/2"), views.map { it.id })
        assertEquals(NestedStatus.Done, views[0].status)
        assertEquals("notes/a.md", views[0].summary)
        assertEquals(0, views[0].depth)
        assertEquals(NestedStatus.Error, views[1].status)
        assertNull(views[1].summary)
        assertEquals(900L, views[1].argumentsBytes)
        assertEquals(1, views[1].depth)
        assertEquals(NestedStatus.Unfinished, views[2].status)
    }

    @Test
    fun buildsLiveRowsAndMarksTheOneTheGuardAsksAbout() {
        val live = listOf(
            NestedCall("C/1", "read", WireJson.parseToJsonElement("""{"path":"/home/me/notes/a.md"}"""), "C", "done"),
            NestedCall("C/2", "bash", WireJson.parseToJsonElement("""{"command":"ls"}"""), "C", "running"),
            NestedCall("C/2/1", "grep", null, "C/2", "running"),
            NestedCall("D/1", "read", null, "D", "running"),
        )
        val views = liveNestedCalls(live, "C", cwd, waiting = setOf("C/2"))
        assertEquals(listOf("C/1", "C/2", "C/2/1"), views.map { it.id })
        assertEquals(NestedStatus.Done, views[0].status)
        assertEquals(NestedStatus.Waiting, views[1].status)
        assertEquals(0, views[1].depth)
        assertEquals(1, views[2].depth)
    }

    @Test
    fun followsTheNestedIds() {
        assertEquals(0, depthUnder("C", "C/1"))
        assertEquals(1, depthUnder("C", "C/1/2"))
        assertEquals(true, belongsUnder("C", "C/1/2"))
        assertEquals(false, belongsUnder("C", "C1/2"))
        assertEquals(false, belongsUnder("C", "C"))
    }

    @Test
    fun keepsRunningCallsUntilTheOuterOneEnds() {
        var now = 1_000L
        val state = NestedCallsState { now }
        state.start("C/1", "read", null, "C")
        state.start("C/1/1", "grep", null, "C/1")
        now = 1_050L
        state.end("C/1/1", isError = false, error = null)
        assertEquals(50L, state.calls[1].durationMs)
        assertEquals("done", state.calls[1].status)
        assertEquals("C/1", state.calls[1].parentToolCallId)
        now = 1_100L
        state.end("C/1", isError = false, error = null)
        assertEquals(100L, state.calls[0].durationMs)
        // Ending the script's own call drops the whole tree: the result message carries it now.
        state.prune("C")
        assertEquals(emptyList<NestedCall>(), state.calls)
    }

    @Test
    fun restoresAndClearsASnapshot() {
        val state = NestedCallsState()
        state.restore(listOf(NestedCall("C/1", "read", null, "C", "running")))
        assertEquals(listOf("C/1"), state.calls.map { it.id })
        state.clear()
        assertEquals(emptyList<NestedCall>(), state.calls)
    }
}
