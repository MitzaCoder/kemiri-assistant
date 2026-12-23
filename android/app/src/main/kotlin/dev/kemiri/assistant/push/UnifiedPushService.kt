package dev.kemiri.assistant.push

import android.content.Context
import dev.kemiri.assistant.app
import dev.kemiri.assistant.data.SignIn
import dev.kemiri.assistant.offline.SyncJob
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.PushService
import org.unifiedpush.android.connector.data.PushEndpoint
import org.unifiedpush.android.connector.data.PushMessage as Envelope

class UnifiedPushService : PushService() {
    override fun onNewEndpoint(endpoint: PushEndpoint, instance: String) = app.push.newEndpoint(endpoint)
    override fun onRegistrationFailed(reason: FailedReason, instance: String) = app.push.registrationFailed()
    override fun onUnregistered(instance: String) = app.push.unregistered()
    override fun onTempUnavailable(instance: String) = app.push.registrationFailed()

    override fun onMessage(message: Envelope, instance: String) {
        decodePush(message.decrypted, message.content)?.let { receivePush(it) }
    }
}

/** A distributor can forward arbitrary bytes. Only accept authenticated Web Push. */
internal fun decodePush(decrypted: Boolean, content: ByteArray): Map<String, String>? {
    if (!decrypted) return null
    return runCatching {
        Json.parseToJsonElement(content.decodeToString()).jsonObject.mapValues { (_, value) ->
            (value as JsonPrimitive).content
        }.takeIf { !it["tag"].isNullOrEmpty() }
    }.getOrNull()
}

internal fun Context.receivePush(data: Map<String, String>) {
    if (app.session.state.value != SignIn.In) return
    if (data["type"] == "sync") return SyncJob.now(this)
    if (!app.settings.notifications.value) return
    if (data["tag"] == "push-enabled") app.push.confirmed()
    if (PushMessage.isClear(data)) app.push.clear(data["tag"] ?: return)
    else PushMessage.of(data)?.let { message ->
        if (message.reminder == null || app.reminderAlarms.firstShow(message.reminder, message.at)) app.push.show(message)
    }
}
