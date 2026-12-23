package dev.kemiri.assistant.data

import kotlinx.serialization.json.JsonPrimitive
import java.net.URLDecoder
import java.net.URLEncoder

/**
 * Links from chats to the notes vault (`web/src/lib/notes/paths.ts`):
 * the vault files a turn's tool calls use open as notes.
 */
object NoteLinks {
    /** The vault's names (`/home/me/Notes`, `~/Notes`), from the chat snapshot. */
    @Volatile
    var roots: List<String> = emptyList()

    private const val PREFIX = "/notes/"

    /** `/notes/<path>`, each segment encoded, as wikilinks point at a note. */
    fun href(path: String): String =
        PREFIX + path.split('/').joinToString("/") { URLEncoder.encode(it, "UTF-8").replace("+", "%20") }

    /** The note a `/notes/…` link opens, or null for any other link. */
    fun pathOf(href: String): String? =
        if (href.startsWith(PREFIX)) href.removePrefix(PREFIX).split('/').joinToString("/") { URLDecoder.decode(it, "UTF-8") }
        else null

    /** The note a file path names: a markdown file under one of [roots]. */
    fun notePathOf(file: String, roots: List<String> = this.roots): String? {
        val trimmed = file.trim()
        if (!trimmed.endsWith(".md", ignoreCase = true)) return null
        for (root in roots) {
            if (!trimmed.startsWith("$root/")) continue
            val rel = trimmed.substring(root.length + 1, trimmed.length - 3)
            if (rel.split('/').all { it.isNotEmpty() && !it.startsWith('.') }) return rel
        }
        return null
    }

    private val ACTIONS = mapOf("write" to NoteAction.Written, "edit" to NoteAction.Edited, "read" to NoteAction.Read)

    /**
     * The notes a turn's tool calls wrote, edited or read
     * (`web/src/lib/notes/touched.ts`), from the calls themselves
     * rather than what the reply says: each note once, with the most that was
     * done to it, changes before reads. Calls that failed or have not
     * finished don't count.
     */
    fun touched(messages: List<AssistantMessage>, results: Map<String, ToolResultMessage>, roots: List<String> = this.roots): List<TouchedNote> {
        val notes = LinkedHashMap<String, NoteAction>()
        for (message in messages) for (block in message.content) {
            if (block !is ToolCall) continue
            val action = ACTIONS[block.name] ?: continue
            val file = (block.arguments["path"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: continue
            val result = results[block.id]
            if (result == null || result.isError) continue
            val path = notePathOf(file, roots) ?: continue
            val before = notes[path]
            if (before == null || action.ordinal < before.ordinal) notes[path] = action
        }
        return notes.map { (path, action) -> TouchedNote(path, action) }.sortedBy { it.action.ordinal }
    }
}

/** What a turn did to a note, most first: wrote it whole, edited it, or read it. */
enum class NoteAction { Written, Edited, Read }

data class TouchedNote(val path: String, val action: NoteAction) {
    val title get() = path.substringAfterLast('/')
}
