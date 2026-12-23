package dev.kemiri.assistant.data

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The same cases as the web's `src/lib/notes/paths.spec.ts` and `touched.spec.ts`. */
class NoteLinksTest {
    private val roots = listOf("/home/me/Notes", "~/Notes")

    @Test
    fun mapsMarkdownFilesInTheVaultToNotes() {
        assertEquals("Facts/Smart ForTwo 450", NoteLinks.notePathOf("/home/me/Notes/Facts/Smart ForTwo 450.md", roots))
        assertEquals("Journal/2026-09-25", NoteLinks.notePathOf(" ~/Notes/Journal/2026-09-25.md ", roots))
    }

    @Test
    fun ignoresOtherFilesHiddenOnesAndOtherFolders() {
        assertNull(NoteLinks.notePathOf("~/Notes/.obsidian/app.md", roots))
        assertNull(NoteLinks.notePathOf("~/Notes/Facts/Car.txt", roots))
        assertNull(NoteLinks.notePathOf("~/NotesOld/Car.md", roots))
        assertNull(NoteLinks.notePathOf("~/Notes/Facts/../../x.md", roots))
    }

    @Test
    fun hrefsRoundTrip() {
        val path = "Knowledge/pi llama-swap (old) + new"
        assertEquals("/notes/Knowledge/pi%20llama-swap%20%28old%29%20%2B%20new", NoteLinks.href(path))
        assertEquals(path, NoteLinks.pathOf(NoteLinks.href(path)))
        assertEquals("Facts/Home (old)", NoteLinks.pathOf("/notes/Facts/Home%20%28old%29"))
        assertNull(NoteLinks.pathOf("https://example.com/notes/x"))
    }

    private fun call(id: String, name: String, path: String) =
        ToolCall(id, name, buildJsonObject { put("path", path) })

    private fun message(vararg content: Content) =
        AssistantMessage(content.toList(), "p", "m", Usage(), "stop", null, 0, null)

    private fun results(vararg done: Pair<String, Boolean>) =
        done.associate { (id, isError) -> id to ToolResultMessage(id, "", emptyList(), null, isError, 0) }

    @Test
    fun keepsTheMostDoneToEachNoteChangesFirst() {
        val messages = listOf(
            message(call("1", "read", "/home/me/Notes/Facts/Car.md"), call("2", "read", "/home/me/Notes/Journal/2026-09-26.md")),
            message(TextContent("Saving."), call("3", "edit", "/home/me/Notes/Journal/2026-09-26.md"), call("4", "write", "/home/me/Notes/Facts/New.md")),
        )
        assertEquals(
            listOf(
                TouchedNote("Facts/New", NoteAction.Written),
                TouchedNote("Journal/2026-09-26", NoteAction.Edited),
                TouchedNote("Facts/Car", NoteAction.Read),
            ),
            NoteLinks.touched(messages, results("1" to false, "2" to false, "3" to false, "4" to false), roots),
        )
    }

    @Test
    fun skipsFailedAndUnfinishedCallsOtherToolsAndOtherFiles() {
        val messages = listOf(
            message(
                call("1", "edit", "/home/me/Notes/Facts/Car.md"),
                call("2", "write", "/home/me/Notes/Facts/Home.md"),
                call("3", "bash", "/home/me/Notes/Facts/Car.md"),
                call("4", "read", "/home/me/Projects/README.md"),
            ),
        )
        assertEquals(emptyList<TouchedNote>(), NoteLinks.touched(messages, results("1" to true, "3" to false, "4" to false), roots))
    }
}
