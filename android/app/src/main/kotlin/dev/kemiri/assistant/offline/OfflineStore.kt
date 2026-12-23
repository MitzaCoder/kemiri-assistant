package dev.kemiri.assistant.offline

import dev.kemiri.assistant.data.WireJson
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonElement
import java.io.File

/** A dataset as the phone keeps it: the server's `{ version, data }` and when it came. */
@Serializable
data class KeptDataset(val version: String, val data: JsonElement, val syncedAt: Long)

/**
 * A chat the phone keeps, or means to: the revision of its copy (empty
 * until there is one), when that came, when the chat was last opened here,
 * and the media its copy names.
 */
@Serializable
data class KeptChat(
    val revision: String = "",
    val syncedAt: Long = 0,
    val openedAt: Long = 0,
    val media: List<String> = emptyList(),
)

/**
 * What the phone keeps of one server to work offline (`docs/OFFLINE.md`), in
 * files under [dir]: each dataset as the server sent it
 * (`datasets/<name>.json`), each chat's copy (`chats/<id>.json`) with an
 * index of them (`chats.json`), the media they name (`media/<id>`), and
 * the replies read aloud there (`speech/<chat>/<turn>.ogg`).
 * Files, as the tickets and the outbox are, rather than a database: it is
 * little (a month of chats, most of it images), read whole, and searched
 * in memory. Every write goes to a temporary file first, so a crash
 * leaves the old copy, never half a new one. Safe to use from several
 * threads.
 */
class OfflineStore(val dir: File) {
    private val datasets = File(dir, "datasets")
    private val chats = File(dir, "chats")
    private val media = File(dir, "media")
    private val speech = File(dir, "speech")
    private val index = File(dir, "chats.json")
    private val indexSerializer = MapSerializer(String.serializer(), KeptChat.serializer())

    @Synchronized
    fun dataset(name: String): KeptDataset? = read(File(datasets, "$name.json"))?.let {
        runCatching { WireJson.decodeFromString(KeptDataset.serializer(), it) }.getOrNull()
    }

    @Synchronized
    fun putDataset(name: String, kept: KeptDataset) {
        write(File(datasets, "$name.json"), WireJson.encodeToString(KeptDataset.serializer(), kept))
    }

    /** The chats kept or meant to be, by id. */
    @Synchronized
    fun chats(): Map<String, KeptChat> = read(index)?.let {
        runCatching { WireJson.decodeFromString(indexSerializer, it) }.getOrNull()
    } ?: emptyMap()

    private fun putChats(all: Map<String, KeptChat>) = write(index, WireJson.encodeToString(indexSerializer, all))

    /** A chat's copy, as `GET /api/sessions/<id>/transcript` gave it. */
    @Synchronized
    fun transcript(id: String): String? = if (safe(id)) read(File(chats, "$id.json")) else null

    @Synchronized
    fun putTranscript(id: String, revision: String, text: String, media: List<String>, now: Long) {
        if (!safe(id)) return
        write(File(chats, "$id.json"), text)
        val all = chats()
        putChats(all + (id to (all[id] ?: KeptChat()).copy(revision = revision, syncedAt = now, media = media)))
    }

    /** The chat was opened here: kept for a month from now, even when older. */
    @Synchronized
    fun opened(id: String, now: Long) {
        if (!safe(id)) return
        val all = chats()
        putChats(all + (id to (all[id] ?: KeptChat()).copy(openedAt = now)))
    }

    @Synchronized
    fun dropChat(id: String) {
        if (!safe(id)) return
        File(chats, "$id.json").delete()
        File(speech, id).deleteRecursively()
        putChats(chats() - id)
    }

    /** Where a reply read aloud is kept, whether it is there or not (`speechPath` on the web). */
    fun speechFile(chat: String, turn: Long): File? = if (safe(chat) && turn >= 0) File(File(speech, chat), "$turn.ogg") else null

    fun putSpeech(chat: String, turn: Long, bytes: ByteArray) {
        val file = speechFile(chat, turn) ?: return
        writeBytes(file, bytes)
    }

    /** The replies kept, as [speechKey]s. */
    fun speechKept(): Set<String> = speech.listFiles()?.flatMap { dir ->
        dir.list()?.mapNotNull { name -> name.removeSuffix(".ogg").toLongOrNull()?.takeIf { name.endsWith(".ogg") }?.let { speechKey(dir.name, it) } }.orEmpty()
    }?.toSet() ?: emptySet()

    /** Where a media file is kept, whether it is there or not. */
    fun mediaFile(id: String): File? = if (MEDIA_ID.matches(id)) File(media, id) else null

    fun hasMedia(id: String) = mediaFile(id)?.isFile == true

    fun putMedia(id: String, bytes: ByteArray) {
        val file = mediaFile(id) ?: return
        writeBytes(file, bytes)
    }

    /** The media files kept. */
    fun mediaIds(): Set<String> = media.list()?.filter { MEDIA_ID.matches(it) }?.toSet() ?: emptySet()

    fun dropMedia(id: String) {
        mediaFile(id)?.delete()
    }

    /** How much the kept files take, in bytes. */
    fun size(): Long = dir.walkTopDown().filter { it.isFile }.sumOf { it.length() }

    /** Forgets everything, as when the server changes. */
    @Synchronized
    fun clear() {
        dir.deleteRecursively()
    }

    private fun read(file: File): String? = if (file.isFile) runCatching { file.readText() }.getOrNull() else null

    private fun write(file: File, text: String) = writeBytes(file, text.toByteArray())

    private fun writeBytes(file: File, bytes: ByteArray) {
        file.parentFile?.mkdirs()
        val tmp = File(file.parentFile, "${file.name}.${Thread.currentThread().id}.tmp")
        tmp.writeBytes(bytes)
        if (!tmp.renameTo(file)) {
            file.delete()
            if (!tmp.renameTo(file)) tmp.delete()
        }
    }

    companion object {
        /** A media id: the start of its content's hash, as the server names it. */
        val MEDIA_ID = Regex("^[0-9a-f]{32}$")

        /** A chat id as a file name: the server's are UUIDs, nothing with a path in it. */
        private val CHAT_ID = Regex("^[0-9A-Za-z-]{1,64}$")

        private fun safe(id: String) = CHAT_ID.matches(id)
    }
}

/** A reply read aloud, named as the server names it: its chat, and when its first message started. */
fun speechKey(chat: String, turn: Long) = "$chat/$turn"
