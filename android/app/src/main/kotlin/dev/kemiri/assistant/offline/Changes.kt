package dev.kemiri.assistant.offline

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.kemiri.assistant.data.Fix
import dev.kemiri.assistant.data.ModelRef
import dev.kemiri.assistant.data.TaskInput
import dev.kemiri.assistant.data.WireJson
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.util.UUID

/**
 * Something the user did that the server must hear of (`docs/OFFLINE.md`):
 * sent at once when it can be, kept until the server has it otherwise.
 * [id] is its `clientId` on the server, so sending it again does it once;
 * [madeAt] is when the user did it.
 */
@Serializable
sealed interface Change {
    val id: String
    val madeAt: Long
}

/** A chat started offline, known here as [chat] (`local-…`) until the server makes it. */
@Serializable @SerialName("chat")
data class NewChat(override val id: String, override val madeAt: Long, val chat: String, val model: ModelRef, val level: String) : Change

/** An image of a queued message, kept in a file of the queue's. */
@Serializable
data class KeptImage(val file: String, val mimeType: String)

/** A message written in [chat]; its [location] is the fix from when it was written. */
@Serializable @SerialName("message")
data class SendMessage(
    override val id: String,
    override val madeAt: Long,
    val chat: String,
    val text: String,
    val images: List<KeptImage> = emptyList(),
    val behavior: String? = null,
    val location: Fix? = null,
) : Change

@Serializable
enum class ReminderAction {
    @SerialName("create") Create,
    @SerialName("set") Set,
    @SerialName("done") Done,
    @SerialName("cancel") Cancel,
    @SerialName("delete") Delete,
}

/**
 * Setting one (a new one has a negative [reminder] until the server makes
 * it), accepting, moving, snoozing (a [Set] to its time), marking done,
 * cancelling or clearing a reminder. [base] is the `editedAt` it was made on.
 */
@Serializable @SerialName("reminder")
data class ReminderChange(
    override val id: String,
    override val madeAt: Long,
    val reminder: Long,
    val action: ReminderAction,
    val text: String? = null,
    val at: Long? = null,
    val notifications: List<Long> = emptyList(),
    val base: Long? = null,
) : Change

@Serializable
enum class TaskAction {
    @SerialName("create") Create,
    @SerialName("save") Save,
    @SerialName("enabled") Enabled,
    @SerialName("delete") Delete,
}

/** A task made (known as `local-…` until the server makes it), changed, paused or deleted; [base] is what it was then. */
@Serializable @SerialName("task")
data class TaskChange(
    override val id: String,
    override val madeAt: Long,
    val task: String,
    val action: TaskAction,
    val input: TaskInput? = null,
    val enabled: Boolean? = null,
    val base: TaskInput? = null,
) : Change

/** A chat's tags replaced; [base] is what they were, so the server keeps changes made elsewhere. */
@Serializable @SerialName("tags")
data class TagsChange(override val id: String, override val madeAt: Long, val chat: String, val tags: List<String>, val base: List<String>) : Change

/** A chat deleted; [base] is its revision then: one changed since asks first. */
@Serializable @SerialName("delete-chat")
data class DeleteChat(override val id: String, override val madeAt: Long, val chat: String, val base: String) : Change

/** A chat's model or effort changed. */
@Serializable @SerialName("chat-model")
data class ChatModel(override val id: String, override val madeAt: Long, val chat: String, val model: ModelRef? = null, val level: String? = null) : Change

/** Settings → Models changed: the server's patch, and the values it changed from. */
@Serializable @SerialName("settings")
data class SettingsChange(override val id: String, override val madeAt: Long, val patch: JsonObject, val base: JsonObject) : Change

/** Settings → Check-ins changed: the patch, and the values it changed from. */
@Serializable @SerialName("checkins")
data class CheckinsChange(override val id: String, override val madeAt: Long, val patch: JsonObject, val base: JsonObject) : Change

/** Settings → Reminders: triage switched. */
@Serializable @SerialName("triage")
data class TriageChange(override val id: String, override val madeAt: Long, val enabled: Boolean, val base: Boolean) : Change

/** A new change's id. */
fun changeId(): String = UUID.randomUUID().toString()

/** An id for something made offline, until the server gives its own. */
fun localId(): String = "local-${UUID.randomUUID()}"

fun isLocal(id: String) = id.startsWith("local-")

/** An id for a reminder made offline: negative, as the server's are not, until the server gives its own. */
fun localReminderId(): Long = -(System.currentTimeMillis() * 1000 + (0..999).random())

/** Why a change waits for the user rather than the network. */
@Serializable
enum class NeedsYouKind {
    /** Changed elsewhere too: keep which? */
    @SerialName("conflict") Conflict,
    /** Deleted elsewhere: set it again, or let the change go? */
    @SerialName("gone") Gone,
    /** The server refused it, saying why. */
    @SerialName("refused") Refused,
}

/** A change the user decides about, with the item as it is now ([current]) and the fields both changed. */
@Serializable
data class NeedsYou(
    val change: Change,
    val kind: NeedsYouKind,
    val message: String,
    val current: JsonElement? = null,
    val fields: List<String> = emptyList(),
    val at: Long,
)

/** What the queue keeps: the changes to send, in order, what waits for the user, and the ids the server gave. */
@Serializable
data class QueueState(
    val changes: List<Change> = emptyList(),
    val needsYou: List<NeedsYou> = emptyList(),
    /** `local-…` chats and tasks, and `reminder:-n` reminders, to the server's ids. */
    val ids: Map<String, String> = emptyMap(),
)

/**
 * The changes waiting for the server, in a file ([file]), so they survive
 * the app being killed: in order, as the user made them. Images of queued
 * messages are files next to it ([images]). Safe to use from several
 * threads; Compose sees [state].
 */
class ChangeQueue(private val file: File) {
    val images = File(file.parentFile, "images")

    var state by mutableStateOf(read())
        private set

    private fun read(): QueueState =
        runCatching { WireJson.decodeFromString(QueueState.serializer(), file.readText()) }.getOrDefault(QueueState())

    @Synchronized
    private fun update(change: (QueueState) -> QueueState) {
        val next = change(state)
        file.parentFile?.mkdirs()
        val tmp = File(file.parentFile, "${file.name}.tmp")
        tmp.writeText(WireJson.encodeToString(QueueState.serializer(), next))
        if (!tmp.renameTo(file)) {
            file.delete()
            tmp.renameTo(file)
        }
        state = next
    }

    val changes get() = state.changes

    fun add(change: Change) = update { it.copy(changes = it.changes + change) }

    /** Takes [change] off the queue: the server has it, or the user decides about it. */
    fun remove(change: Change) {
        update { it.copy(changes = it.changes.filterNot { c -> c.id == change.id }) }
        dropImages(change)
    }

    /** Replaces a queued change, as when a change before it moved its base on. */
    fun replace(change: Change) = update { s -> s.copy(changes = s.changes.map { if (it.id == change.id) change else it }) }

    /** Puts [change] back first, as when the user keeps theirs over a conflict. */
    fun first(change: Change) = update { it.copy(changes = listOf(change) + it.changes.filterNot { c -> c.id == change.id }) }

    /** [change] waits for the user: off the queue, onto the list. */
    fun park(entry: NeedsYou) = update { s ->
        s.copy(changes = s.changes.filterNot { it.id == entry.change.id }, needsYou = s.needsYou.filterNot { it.change.id == entry.change.id } + entry)
    }

    /** The user decided about [entry]. */
    fun settle(entry: NeedsYou, dropImages: Boolean = true) {
        update { s -> s.copy(needsYou = s.needsYou.filterNot { it.change.id == entry.change.id }) }
        if (dropImages) dropImages(entry.change)
    }

    /**
     * The server made what [local] stood for as [real]: later changes name
     * it by the server's id from now on.
     */
    fun resolve(local: String, real: String) = update { s ->
        s.copy(changes = s.changes.map { renamed(it, local, real) }, needsYou = s.needsYou.map { it.copy(change = renamed(it.change, local, real)) }, ids = s.ids + (local to real))
    }

    /** A chat started offline gets another model or effort before the server made it. */
    fun changeNewChat(local: String, model: ModelRef?, level: String?) = update { s ->
        s.copy(changes = s.changes.map { if (it is NewChat && it.chat == local) it.copy(model = model ?: it.model, level = level ?: it.level) else it })
    }

    /** A chat started offline deleted before the server made it: none of it goes. */
    fun dropChat(local: String) {
        val gone = state.changes.filter { it is NewChat && it.chat == local || it is SendMessage && it.chat == local || it is TagsChange && it.chat == local || it is ChatModel && it.chat == local }
        update { s -> s.copy(changes = s.changes - gone.toSet()) }
        gone.forEach(::dropImages)
    }

    /** The server's id of something made offline, once it has one. */
    fun idOf(local: String): String? = state.ids[local]

    /** Keeps a queued message's image; returns what the message names it by. */
    fun keepImage(bytes: ByteArray, mimeType: String): KeptImage {
        images.mkdirs()
        val name = UUID.randomUUID().toString()
        File(images, name).writeBytes(bytes)
        return KeptImage(name, mimeType)
    }

    fun imageBytes(image: KeptImage): ByteArray? = File(images, image.file).takeIf { it.isFile }?.readBytes()

    private fun dropImages(change: Change) {
        if (change is SendMessage) for (image in change.images) File(images, image.file).delete()
    }

    fun clear() {
        update { QueueState() }
        images.deleteRecursively()
    }

    companion object {
        /** The key a reminder made offline is resolved by. */
        fun reminderKey(id: Long) = "reminder:$id"

        /** [change], naming what [local] stood for by [real]. */
        fun renamed(change: Change, local: String, real: String): Change = when (change) {
            is SendMessage -> if (change.chat == local) change.copy(chat = real) else change
            is TagsChange -> if (change.chat == local) change.copy(chat = real) else change
            is DeleteChat -> if (change.chat == local) change.copy(chat = real) else change
            is ChatModel -> if (change.chat == local) change.copy(chat = real) else change
            is TaskChange -> if (change.task == local) change.copy(task = real) else change
            is ReminderChange -> if (reminderKey(change.reminder) == local) change.copy(reminder = real.toLong()) else change
            else -> change
        }
    }
}
