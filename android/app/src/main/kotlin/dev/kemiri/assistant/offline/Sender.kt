package dev.kemiri.assistant.offline

import android.util.Base64
import dev.kemiri.assistant.data.ApiException
import dev.kemiri.assistant.data.ImageContent
import dev.kemiri.assistant.data.AssistantApi
import dev.kemiri.assistant.data.Reminder
import dev.kemiri.assistant.data.ThinkingLevel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.io.IOException

/** How sending a change went. */
sealed interface Delivery {
    /** The server has it; [result] is what it made (a chat's or a task's id, a reminder). */
    data class Ok(val result: Any? = null) : Delivery
    /** Out of reach: the change waits. */
    data class Unreachable(val error: Throwable) : Delivery
    /** The server refused it, saying why. */
    data class Refused(val message: String) : Delivery
    /** Changed elsewhere too: the item as it is now, and the fields both changed. */
    data class Conflict(val message: String, val current: JsonElement?, val fields: List<String>) : Delivery
    /** What it changes was deleted elsewhere. */
    data class Gone(val message: String) : Delivery
}

/** Deleting something already gone is done; changing it is not. */
private fun deletes(change: Change) = change is DeleteChat ||
    (change is ReminderChange && change.action == ReminderAction.Delete) ||
    (change is TaskChange && change.action == TaskAction.Delete)

/** How a failed request counts: out of reach, a conflict, gone, or refused. */
fun classify(change: Change, e: Throwable): Delivery = when {
    e is ApiException && e.status == 409 && e.conflict != null -> Delivery.Conflict(
        e.message ?: "",
        e.conflict["current"],
        (e.conflict["fields"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList(),
    )
    unreachable(e) -> Delivery.Unreachable(e)
    // A 500 is the server's own trouble, as a restart's 502 is: the change waits rather than being lost.
    e is ApiException && e.status >= 500 -> Delivery.Unreachable(e)
    e is ApiException && e.status == 404 -> if (deletes(change)) Delivery.Ok() else Delivery.Gone(e.message ?: "")
    e is ApiException -> Delivery.Refused(e.message ?: "HTTP ${e.status}")
    e is IOException -> Delivery.Unreachable(e)
    else -> Delivery.Refused(e.message ?: e.javaClass.simpleName)
}

/** Sends changes to the server's JSON API, one at a time, each saying what it was made on. */
class Sender(private val api: AssistantApi) {
    suspend fun deliver(change: Change, queue: ChangeQueue): Delivery = try {
        Delivery.Ok(perform(change, queue))
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        classify(change, e)
    }

    /** Something made offline that the server has not made, because the change that makes it waits for the user. */
    private fun notMade(): Nothing = throw ApiException(400, "It was not made: see the change before it.")

    private suspend fun perform(change: Change, queue: ChangeQueue): Any? = when (change) {
        is NewChat -> api.createChat(change.model, ThinkingLevel.of(change.level), clientId = change.id)
        is SendMessage -> {
            if (isLocal(change.chat)) notMade()
            val images = withContext(Dispatchers.IO) {
                change.images.mapNotNull { image ->
                    queue.imageBytes(image)?.let { ImageContent(Base64.encodeToString(it, Base64.NO_WRAP), image.mimeType) }
                }
            }
            api.send(change.chat, change.text, images, change.behavior, change.location, clientId = change.id, writtenAt = change.madeAt)
        }
        is ReminderChange -> reminder(change)
        is TaskChange -> {
            if (isLocal(change.task) && change.action != TaskAction.Create) notMade()
            when (change.action) {
                TaskAction.Create -> api.saveTask(null, change.input!!, clientId = change.id)
                TaskAction.Save -> api.saveTask(change.task, change.input!!, base = change.base)
                TaskAction.Enabled -> api.setTaskEnabled(change.task, change.enabled!!, base = change.base)
                TaskAction.Delete -> api.deleteTask(change.task, base = change.base)
            }
        }
        is TagsChange -> {
            if (isLocal(change.chat)) notMade()
            api.setTags(change.chat, change.tags, change.base)
        }
        is DeleteChat -> if (isLocal(change.chat)) Unit else api.deleteSession(change.chat, change.base)
        is ChatModel -> {
            if (isLocal(change.chat)) notMade()
            change.model?.let { api.setModel(change.chat, it) }
            change.level?.let { api.setThinkingLevel(change.chat, ThinkingLevel.of(it)) }
        }
        is SettingsChange -> api.patchSettings(change.patch, change.base)
        is CheckinsChange -> api.updateCheckins(change.patch, change.base)
        is TriageChange -> api.setTriage(change.enabled, change.base)
    }

    private suspend fun reminder(change: ReminderChange): Reminder? {
        if (change.reminder < 0 && change.action != ReminderAction.Create) notMade()
        val made = AssistantApi.Made(change.madeAt, change.base)
        return when (change.action) {
            ReminderAction.Create -> api.createReminder(change.text!!, change.at!!, change.notifications, clientId = change.id, madeAt = change.madeAt)
            ReminderAction.Set -> api.setReminder(change.reminder, change.at, change.text, made)
            ReminderAction.Done -> api.doneReminder(change.reminder, made)
            ReminderAction.Cancel -> api.cancelReminder(change.reminder, made)
            ReminderAction.Delete -> {
                api.deleteReminder(change.reminder)
                null
            }
        }
    }
}
