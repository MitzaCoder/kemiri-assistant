package dev.kemiri.assistant.offline

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.kemiri.assistant.data.AssistantApi
import dev.kemiri.assistant.data.WireJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import java.io.File
import java.util.UUID

/** A recording made offline, waiting to be written out, for the composer of [chat] (a chat's id, or `new`). */
@Serializable
data class VoiceNote(
    val id: String,
    val chat: String,
    val mimeType: String,
    val madeAt: Long,
    /** Why the server could not write it out; it is not tried again, and its composer says so. */
    val error: String? = null,
)

/**
 * Dictation recorded offline (`docs/OFFLINE.md`): kept in files under [dir]
 * until the server can transcribe it, then handed to the composer it was
 * recorded in ([texts]), for the user to read over before sending, as
 * dictation always is. Nothing is sent by itself.
 */
class VoiceNotes(private val dir: File) {
    private val index = File(dir, "notes.json")
    private val serializer = ListSerializer(VoiceNote.serializer())

    var notes by mutableStateOf(read())
        private set

    /** Written out and not yet taken, by the composer they are for. */
    val texts = mutableStateMapOf<String, List<String>>()

    private fun read(): List<VoiceNote> = runCatching { WireJson.decodeFromString(serializer, index.readText()) }.getOrDefault(emptyList())

    @Synchronized
    private fun save(list: List<VoiceNote>) {
        dir.mkdirs()
        val tmp = File(dir, "notes.json.tmp")
        tmp.writeText(WireJson.encodeToString(serializer, list))
        if (!tmp.renameTo(index)) {
            index.delete()
            tmp.renameTo(index)
        }
        notes = list
    }

    /** How many wait for the composer of [chat]. */
    fun waiting(chat: String) = notes.count { it.chat == chat && it.error == null }

    /** The composer of [chat] said why these could not be written out: they go. */
    fun dismissFailed(chat: String) {
        val failed = notes.filter { it.chat == chat && it.error != null }
        failed.forEach { File(dir, it.id).delete() }
        if (failed.isNotEmpty()) save(notes - failed.toSet())
    }

    fun keep(chat: String, bytes: ByteArray, mimeType: String) {
        val note = VoiceNote(UUID.randomUUID().toString(), chat, mimeType, System.currentTimeMillis())
        dir.mkdirs()
        File(dir, note.id).writeBytes(bytes)
        save(notes + note)
    }

    /** The composer of [chat] took what was written out for it. */
    fun taken(chat: String) {
        texts.remove(chat)
    }

    /**
     * Writes out what waits, oldest first, with the speech model [engine];
     * [rename] gives the id a chat started offline has on the server now.
     * Throws when the server is out of reach, leaving the rest for later.
     */
    suspend fun transcribe(api: AssistantApi, engine: String, rename: (String) -> String?) {
        for (note in notes.filter { it.error == null }) {
            val file = File(dir, note.id)
            val bytes = withContext(Dispatchers.IO) { file.takeIf { it.isFile }?.readBytes() }
            val chat = rename(note.chat) ?: note.chat
            if (bytes != null) {
                val text = try {
                    api.transcribe(bytes, note.mimeType, engine).text.trim()
                } catch (e: Exception) {
                    if (e is kotlinx.coroutines.CancellationException || unreachable(e)) throw e
                    // Refused: kept, said in its composer, and not tried again.
                    save(notes.map { if (it.id == note.id) it.copy(chat = chat, error = e.message ?: e.javaClass.simpleName) else it })
                    continue
                }
                if (text.isNotEmpty()) texts[chat] = (texts[chat] ?: emptyList()) + text
            }
            file.delete()
            save(notes.filterNot { it.id == note.id })
        }
    }
}
