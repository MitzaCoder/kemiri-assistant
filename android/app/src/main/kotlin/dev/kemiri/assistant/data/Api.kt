package dev.kemiri.assistant.data

import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.KSerializer
import dev.kemiri.assistant.phone.NotificationEvent
import kotlinx.serialization.SerialName
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.sse.EventSource
import okhttp3.sse.EventSourceListener
import okhttp3.sse.EventSources
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * A request the server refused, with the message it gave (`error(400, …)`),
 * or a network failure. A change made offline that meets one made
 * elsewhere is a 409 with [conflict]: the item as it is now (`current`) and
 * the fields both changed (`fields`).
 */
class ApiException(val status: Int, message: String, val conflict: JsonObject? = null, val payload: JsonObject? = null) : IOException(message)

/** A page file the WebView loads: its bytes and the server's content type. */
data class ApiResource(val status: Int, val bytes: ByteArray, val contentType: String?)

// ------------------------------------------------------------------ tasks

@OptIn(ExperimentalSerializationApi::class)
@Serializable
@JsonClassDiscriminator("kind")
sealed interface TaskSchedule {
    @Serializable @SerialName("once")
    data class Once(val at: String) : TaskSchedule

    @Serializable @SerialName("cron")
    data class Cron(val cron: String) : TaskSchedule
}

@Serializable
data class TaskInfo(
    val id: String,
    val title: String,
    val prompt: String,
    val schedule: TaskSchedule,
    val sessionId: String? = null,
    val model: ModelRef? = null,
    val thinkingLevel: String? = null,
    val enabled: Boolean,
    val nextRunAt: Long? = null,
    val lastRunAt: Long? = null,
    val lastSessionId: String? = null,
    val lastStatus: String? = null,
    val lastError: String? = null,
    val running: Boolean = false,
)

@Serializable
data class TaskInput(
    val title: String,
    val prompt: String,
    val schedule: TaskSchedule,
    val sessionId: String?,
    val model: ModelRef? = null,
    val thinkingLevel: String? = null,
    val enabled: Boolean? = null,
)

// ------------------------------------------------------------------ notes

/** A note in the vault (`web/src/lib/notes/types.ts`); [path] has no `.md`. */
@Serializable
data class NoteSummary(val path: String, val title: String, val folder: String, val modified: Long)

@Serializable
data class NoteProperty(val key: String, val values: List<String>)

/** A note to read: its frontmatter as properties, and wikilinks as links to `/notes/<path>`. */
@Serializable
data class Note(
    val path: String,
    val title: String,
    val folder: String,
    val modified: Long,
    val properties: List<NoteProperty>,
    val body: String,
    val backlinks: List<NoteSummary>,
)

// ---------------------------------------------------------- notifications

/** One thing the phone showed (`web/src/lib/apps/notifications/types.ts`). */
@Serializable
data class PhoneNotification(
    val id: Long,
    val app: String,
    @SerialName("package") val packageName: String,
    val conversation: String? = null,
    val sender: String? = null,
    val title: String? = null,
    val text: String? = null,
    val postedAt: Long,
    val removedAt: Long? = null,
    val removal: String? = null,
)

@Serializable
data class NotificationApp(val app: String, @SerialName("package") val packageName: String, val count: Int)

/**
 * A phone that sends its notifications (`PhoneDevice` in the web app).
 * [listener] is `connected`, `disconnected`, `no-access` or `off` (null for
 * an app too old to say), and [listenerSince] is when it changed to that.
 */
@Serializable
data class PhoneDevice(
    val id: String,
    val seenAt: Long,
    val listener: String? = null,
    val listenerSince: Long? = null,
)

@Serializable
data class NotificationList(
    val notifications: List<PhoneNotification>,
    val apps: List<NotificationApp>,
    /** The suggestions and reminders set that are about the notifications, soonest first. */
    val reminders: List<Reminder> = emptyList(),
    /** The phones that send them, last seen first (`NotificationStore.devices`). */
    val devices: List<PhoneDevice> = emptyList(),
)

// -------------------------------------------------------------- reminders

/**
 * A notification a reminder is about, as it was when the reminder was
 * made (`ReminderSource` in `web/src/lib/apps/reminders/types.ts`);
 * [kept] while the notifications page still has it.
 */
@Serializable
data class ReminderSource(
    val id: Long,
    val app: String,
    @SerialName("package") val packageName: String,
    val conversation: String? = null,
    val sender: String? = null,
    val title: String? = null,
    val text: String? = null,
    val postedAt: Long,
    val kept: Boolean = true,
) {
    /** As a notification, for what shows both (`whoOf`). */
    fun asNotification() = PhoneNotification(id, app, packageName, conversation, sender, title, text, postedAt)
}

/** The chat a reminder was set in; [kept] while it still exists. */
@Serializable
data class ReminderChat(val id: String, val title: String? = null, val kept: Boolean = true)

/**
 * A reminder (`Reminder` in the web app's types). [status] is `suggested`
 * (by the triage run, not accepted yet), `set`, `fired` (went off),
 * `done`, `dismissed` or `cancelled`; [by] is `triage`, `user` or `chat`.
 */
@Serializable
data class Reminder(
    val id: Long,
    val text: String,
    val at: Long,
    val status: String,
    val by: String,
    val createdAt: Long,
    /** When it last changed. */
    val updatedAt: Long = 0,
    /** When the user or a chat last changed it (going off is not a change): a change made offline says it was made on this. */
    val editedAt: Long = 0,
    val closedAt: Long? = null,
    val notifications: List<ReminderSource> = emptyList(),
    val chat: ReminderChat? = null,
    /** One of its notifications looks addressed to an assistant rather than to the user. */
    val suspect: Boolean = false,
) {
    val suggested get() = status == "suggested"
    val set get() = status == "set"
    /** Over: it went off, was done, dismissed or cancelled. */
    val past get() = !suggested && !set
}

@Serializable
data class ReminderList(
    val suggested: List<Reminder>,
    val upcoming: List<Reminder>,
    val history: List<Reminder>,
    val historyCount: Int,
)

@Serializable
data class ReminderSummary(val suggested: Int)

/**
 * What asking the assistant for a reminder gave (`DraftResult` in the web app's
 * types): its draft, or, when it could not ([error]), the reminder as it
 * was, or one made from the notification.
 */
@Serializable
data class DraftResult(val text: String, val at: Long, val drafted: Boolean, val error: String? = null)

@Serializable
data class TriageState(val enabled: Boolean, val lastRunAt: Long? = null, val lastError: String? = null)


@Serializable
data class Transcription(val text: String = "", val language: String? = null, val duration: Double = 0.0)

// -------------------------------------------------------------------- api

/** A browser or phone signed in as the owner (`GET /api/devices`, `#lib/server/auth/devices`). */
@Serializable
data class SignedInDevice(
    val id: String,
    /** This phone: it signs out from Settings instead of being revoked. */
    val current: Boolean,
    val userAgent: String? = null,
    val ipAddress: String? = null,
    val createdAt: Long = 0,
    /** Last time it was used (the server refreshes it at most once a day). */
    val updatedAt: Long = 0,
    val expiresAt: Long = 0,
)

@Serializable
private data class DeviceList(val devices: List<SignedInDevice>)

/**
 * The server's JSON API (`web/src/routes/api`, see its README).
 * [base] is read per call, so changing the server in settings takes effect
 * at once.
 *
 * Every call carries the session as `Authorization: Bearer` (`AUTH.md`),
 * event streams and the WebView's page files included: they all go through
 * [client], and the streaming and thinking clients derive from it.
 */
class AssistantApi(
    private val base: () -> HttpUrl,
    private val token: () -> String? = { null },
    /** The origins the session may be sent to. By default the one [base] names. */
    private val origins: () -> List<HttpUrl> = { listOf(base()) },
) {
    /** The server refused a request that carried a session: it ended. Set by the app (`Session.expire`). */
    var onUnauthorized: (() -> Unit)? = null

    private val client = OkHttpClient.Builder()
        .addInterceptor { chain ->
            val request = chain.request()
            // The session goes to the paired server's routes alone: the same client
            // loads images from any host a chat, a page or a card names, and the token
            // opens the agent (`AUTH.md`). The origins are read per call, as `base` is.
            val bearer = if (sameOrigin(request.url, origins())) token() else null
            val authorized = if (bearer == null) request
            else request.newBuilder().header("Authorization", "Bearer $bearer").build()
            val response = chain.proceed(authorized)
            // A 401 on a request that carried the session is not a refusal of what
            // was sent: the session expired or was revoked, and pairing again is needed.
            if (response.code == 401 && bearer != null) onUnauthorized?.invoke()
            response
        }
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(120, TimeUnit.SECONDS)
        .build()

    /** The address every call goes to: the route the paired server answered on. */
    val server: HttpUrl get() = base()

    /** The origins the session is sent to: the paired server's routes, and no other host. */
    val trusted: List<HttpUrl> get() = origins()

    /** The same client, for what loads a URL of its own (images), so it sends the session too. */
    val httpClient: OkHttpClient get() = client

    /** Pairing, without the session interceptor: there is no session yet, or a dead one. */
    private val anonymous = client.newBuilder().apply { interceptors().clear() }.build()

    /** The event stream pings every 15 s; a silent minute means the connection is gone. */
    private val streaming = client.newBuilder().readTimeout(45, TimeUnit.SECONDS).build()

    /** A model's answer, as a reminder's draft, can take a local model a few minutes. */
    private val thinking = client.newBuilder().readTimeout(180, TimeUnit.SECONDS).build()

    private val json = "application/json".toMediaType()

    private fun url(path: String): HttpUrl = url(base(), path)

    /** A path on [server] (pairing names a route, which may not be the saved one yet). */
    private fun url(server: HttpUrl, path: String): HttpUrl =
        server.resolve(path) ?: throw ApiException(0, "Bad server URL")

    private fun request(path: String) = Request.Builder().url(url(path)).header("accept", "application/json")

    private fun request(server: HttpUrl, path: String) =
        Request.Builder().url(url(server, path)).header("accept", "application/json")

    private suspend fun send(request: Request, via: OkHttpClient = client): String =
        conditional(request, via) ?: throw ApiException(304, "HTTP 304")

    /**
     * The body, or null for a 304: what [request] asked `If-None-Match` for
     * has not changed. Read off the main thread: a body bigger than what
     * came with the headers is read from the network.
     */
    private suspend fun conditional(request: Request, via: OkHttpClient = client): String? {
        val response = via.newCall(request).await()
        return withContext(Dispatchers.IO) {
            response.use {
                if (it.code == 304) return@withContext null
                val body = it.body.string()
                if (!it.isSuccessful) {
                    val json = runCatching { WireJson.parseToJsonElement(body).jsonObject }.getOrNull()
                    throw ApiException(it.code, json?.string("message") ?: "HTTP ${it.code}", json?.obj("conflict"), json)
                }
                body
            }
        }
    }

    /** The body and its `ETag`, or a null body with the current `ETag` for a 304 (nothing changed). */
    private suspend fun conditionalPair(request: Request, via: OkHttpClient = client): Pair<String?, String?> {
        val response = via.newCall(request).await()
        return withContext(Dispatchers.IO) {
            response.use {
                if (it.code == 304) return@withContext null to it.header("etag")
                val body = it.body.string()
                if (!it.isSuccessful) {
                    val json = runCatching { WireJson.parseToJsonElement(body).jsonObject }.getOrNull()
                    throw ApiException(it.code, json?.string("message") ?: "HTTP ${it.code}", json?.obj("conflict"), json)
                }
                body to it.header("etag")
            }
        }
    }

    private fun unlessUnchanged(url: HttpUrl, known: String?) = Request.Builder().url(url).header("accept", "application/json")
        .apply { if (known != null) header("if-none-match", "\"$known\"") }.get().build()

    private suspend fun get(path: String) = send(request(path).get().build())

    private suspend fun post(path: String, body: JsonElement? = null, method: String = "POST", headers: Map<String, String> = emptyMap()) =
        send(request(path).apply { headers.forEach { (k, v) -> header(k, v) } }.method(method, (body?.toString() ?: "{}").toRequestBody(json)).build())

    /** A JSON body for a request that has none: a production build's CSRF check refuses changes without a content type. */
    private fun empty() = "{}".toRequestBody(json)

    private fun <T> decode(serializer: KSerializer<T>, body: String) = WireJson.decodeFromString(serializer, body)

    suspend fun models(): ModelCatalog = decode(ModelCatalog.serializer(), get("api/models"))

    /** Every dataset's version (`GET /api/sync`): the phone fetches those that changed. */
    suspend fun syncVersions(): Map<String, String> =
        WireJson.parseToJsonElement(get("api/sync")).jsonObject.obj("versions")
            ?.mapValues { (_, v) -> (v as? JsonPrimitive)?.contentOrNull ?: "" } ?: emptyMap()

    /**
     * A dataset (`GET /api/sync/<name>`) as `{ version, data }`, or null when
     * [known] is its version still. [since] asks for what changed after it.
     */
    suspend fun dataset(name: String, known: String?, since: String? = null): String? {
        val url = url("api/sync/$name").newBuilder().apply { if (since != null) addQueryParameter("since", since) }.build()
        return conditional(unlessUnchanged(url, known))
    }

    /** A chat's copy for offline (`GET /api/sessions/<id>/transcript`), or null when [revision] is its revision still. */
    suspend fun transcript(sessionId: String, revision: String?): String? =
        conditional(unlessUnchanged(url("api/sessions/$sessionId/transcript"), revision))

    /** A subagent's own transcript, read-only in the panel (`GET /api/sessions/<id>/subagents/<childId>/transcript`); online only. */
    suspend fun subagentTranscript(sessionId: String, childId: String): String =
        get("api/sessions/$sessionId/subagents/$childId/transcript")

    /** Gets a nudge that shows nothing when the server's data changes, to sync in the background. */
    suspend fun registerSync(token: String) {
        post("api/sync/devices", buildJsonObject { put("token", token) })
    }

    /** Stops the server's nudges to this install, when it signs out. */
    suspend fun unregisterSync(token: String) {
        post("api/sync/devices", buildJsonObject { put("token", token) }, "DELETE")
    }

    /** The train tickets still to travel on (the tickets app), as JSON to keep on the phone too. */
    suspend fun ticketsJson(): String = get("api/apps/tickets")

    /** Where a file kept with a chat is (`#lib/media`); [download] saves it under that name. */
    fun mediaUrl(id: String, download: String? = null): String =
        url("api/media/$id").newBuilder().apply { if (download != null) addQueryParameter("download", download) }.build().toString()

    /** A file kept with a chat, such as an image a card shows; read off the main thread, as it can be large. */
    suspend fun mediaBytes(id: String): ByteArray = withContext(Dispatchers.IO) {
        client.newCall(Request.Builder().url(url("api/media/$id")).get().build()).execute().use {
            if (!it.isSuccessful) throw ApiException(it.code, "HTTP ${it.code}")
            it.body.bytes()
        }
    }

    /** A reply's audio (`GET /api/sessions/<id>/speech/<turn>`, see "Speech" in the web app's README): Ogg Opus. */
    fun speechUrl(chat: String, turn: Long): HttpUrl = url("api/sessions/$chat/speech/$turn")

    /**
     * A reply's audio once the server kept it whole, or null while it is
     * still read: then it streams, with no length, and is left unread.
     */
    suspend fun keptSpeech(chat: String, turn: Long): ByteArray? = withContext(Dispatchers.IO) {
        client.newCall(Request.Builder().url(speechUrl(chat, turn)).get().build()).execute().use {
            if (!it.isSuccessful) throw ApiException(it.code, "HTTP ${it.code}")
            if (it.header("content-length") == null) null else it.body.bytes()
        }
    }

    suspend fun toolIsolation(enable: Boolean? = null): String {
        val route = "api/tool-isolation"
        val response = if (enable == null) get(route) else post(route, buildJsonObject {
            put("choice", if (enable) "isolate" else "allow-host-access")
        })
        val body = WireJson.parseToJsonElement(response).jsonObject
        val status = body.string("status") ?: "error"
        return if (status == "unavailable") body.string("reason") ?: status else status
    }

    suspend fun skillAccounts(id: String? = null, email: String? = null, secret: String? = null): List<SkillAccount> {
        val route = "api/skill-accounts"
        val request = request(route)
        if (id != null) {
            val body = buildJsonObject {
                put("id", id)
                if (secret == null) put("remove", true) else {
                    put("secret", secret)
                    if (email != null) put("email", email)
                }
            }
            request.post(body.toString().toRequestBody(json))
        }
        val direct = client.newBuilder().followRedirects(false).build()
        return decode(ListSerializer(SkillAccount.serializer()), send(request.build(), direct))
    }

    suspend fun settings(): ServerSettings = decode(ServerSettings.serializer(), get("api/settings"))

    /** Changes the settings given; returns them all, the effort fitted to the model. */
    suspend fun updateSettings(model: ModelRef? = null, level: ThinkingLevel? = null): ServerSettings {
        val body = buildJsonObject {
            if (model != null) put("defaultModel", WireJson.encodeToJsonElement(model))
            if (level != null) put("defaultThinkingLevel", level.wire)
        }
        return decode(ServerSettings.serializer(), post("api/settings", body, "PATCH"))
    }

    /**
     * Picks a part's model, or with `null` has it follow the chats' again;
     * returns all settings.
     */
    suspend fun setUseModel(use: ModelUse, model: ModelRef?): ServerSettings =
        patchUse(use) { put("model", model?.let { WireJson.encodeToJsonElement(it) } ?: JsonNull) }

    /** Picks a part's effort, or with `null` goes back to its default; returns all settings. */
    suspend fun setUseEffort(use: ModelUse, level: ThinkingLevel?): ServerSettings =
        patchUse(use) { put("thinkingLevel", level?.wire?.let(::JsonPrimitive) ?: JsonNull) }

    private suspend fun patchUse(use: ModelUse, change: JsonObjectBuilder.() -> Unit): ServerSettings {
        val body = buildJsonObject { putJsonObject("uses") { putJsonObject(use.wire, change) } }
        return decode(ServerSettings.serializer(), post("api/settings", body, "PATCH"))
    }

    suspend fun sessions(): List<SessionSummary> =
        WireJson.parseToJsonElement(get("api/sessions")).jsonArray.map {
            WireJson.decodeFromJsonElement(SessionSummary.serializer(), it)
        }

    /** Creates a chat; [clientId] makes one started offline once, however often it is sent. */
    suspend fun createChat(model: ModelRef, level: ThinkingLevel, clientId: String? = null): String {
        val body = buildJsonObject {
            put("model", WireJson.encodeToJsonElement(model))
            put("thinkingLevel", level.wire)
            if (clientId != null) put("clientId", clientId)
        }
        return WireJson.parseToJsonElement(post("api/sessions", body)).jsonObject.string("id")!!
    }

    /** Sends a message; one queued offline has a [clientId] (sent once) and says when it was written. */
    suspend fun send(
        sessionId: String,
        text: String,
        images: List<ImageContent>,
        behavior: String? = null,
        location: Fix? = null,
        clientId: String? = null,
        writtenAt: Long? = null,
    ) {
        val body = buildJsonObject {
            put("text", text)
            if (clientId != null) put("clientId", clientId)
            if (writtenAt != null) put("writtenAt", writtenAt)
            if (images.isNotEmpty()) {
                put("images", buildJsonArray {
                    for (image in images) add(buildJsonObject {
                        put("type", "image")
                        put("mimeType", image.mimeType)
                        put("data", image.data)
                    })
                })
            }
            if (behavior != null) put("behavior", behavior)
            if (location != null) {
                put("location", buildJsonObject {
                    put("lat", location.lat)
                    put("lon", location.lon)
                    location.accuracy?.let { put("accuracy", it) }
                    location.heading?.let { put("heading", it) }
                    location.speed?.let { put("speed", it) }
                    put("at", location.at)
                })
            }
        }
        post("api/sessions/$sessionId/messages", body)
    }

    /** Stops the run; returns the queued messages, for the composer. */
    suspend fun abort(sessionId: String): List<String> =
        stringList(WireJson.parseToJsonElement(post("api/sessions/$sessionId/abort")).jsonObject["restored"])

    suspend fun setModel(sessionId: String, model: ModelRef) {
        post("api/sessions/$sessionId/model", buildJsonObject { put("model", WireJson.encodeToJsonElement(model)) }, "PUT")
    }

    suspend fun setThinkingLevel(sessionId: String, level: ThinkingLevel) {
        post("api/sessions/$sessionId/thinking-level", buildJsonObject { put("level", level.wire) }, "PUT")
    }

    suspend fun rename(sessionId: String, name: String) {
        post("api/sessions/$sessionId/name", buildJsonObject { put("name", name) }, "PUT")
    }

    /** Replaces the chat's tags; returns them as stored (normalized, sorted). [base], what they were offline, keeps others' changes. */
    suspend fun setTags(sessionId: String, tags: List<String>, base: List<String>? = null): List<String> =
        stringList(WireJson.parseToJsonElement(post("api/sessions/$sessionId/tags", buildJsonObject {
            put("tags", WireJson.encodeToJsonElement(tags))
            if (base != null) put("base", WireJson.encodeToJsonElement(base))
        }, "PUT")).jsonObject["tags"])

    /** Answers an extension's question; false when it is no longer open (answered elsewhere, or its run stopped). */
    suspend fun answerUi(sessionId: String, requestId: String, response: JsonObject): Boolean = try {
        post("api/sessions/$sessionId/ui/$requestId", response)
        true
    } catch (e: ApiException) {
        if (e.status != 409) throw e
        false
    }

    /**
     * Whether someone looks at the chat, so the server skips notifications
     * while so, and the app's language, which the command checker explains calls in.
     */
    suspend fun attention(sessionId: String, viewer: String, attending: Boolean, locale: String) {
        post("api/sessions/$sessionId/attention", buildJsonObject {
            put("viewer", viewer)
            put("attending", attending)
            put("locale", locale)
        })
    }

    suspend fun tasks(): List<TaskInfo> =
        WireJson.parseToJsonElement(get("api/tasks")).jsonArray.map {
            WireJson.decodeFromJsonElement(TaskInfo.serializer(), it)
        }

    private fun taskJson(task: TaskInput): JsonObject {
        // Null fields are left out, but a missing sessionId is invalid: null means a new chat per run.
        val encoded = WireJson.encodeToJsonElement(task).jsonObject
        return if ("sessionId" in encoded) encoded else JsonObject(encoded + ("sessionId" to JsonNull))
    }

    /**
     * Creates a task (returning its id), or replaces task [id]. [base] is the
     * task as it was when changed offline; [clientId] makes one made offline once.
     */
    suspend fun saveTask(id: String?, task: TaskInput, base: TaskInput? = null, clientId: String? = null): String? {
        val body = buildJsonObject {
            put("task", taskJson(task))
            if (base != null) put("base", taskJson(base))
            if (clientId != null) put("clientId", clientId)
        }
        if (id != null) {
            post("api/tasks/$id", body, "PUT")
            return id
        }
        return WireJson.parseToJsonElement(post("api/tasks", body)).jsonObject.string("id")
    }

    suspend fun setTaskEnabled(id: String, enabled: Boolean, base: TaskInput? = null) {
        post("api/tasks/$id/enabled", buildJsonObject {
            put("enabled", enabled)
            if (base != null) put("base", taskJson(base))
        }, "PUT")
    }

    /** Deletes a chat; [base], its revision when deleted offline, makes one changed since a conflict. */
    suspend fun deleteSession(sessionId: String, base: String? = null) {
        val url = url("api/sessions/$sessionId").newBuilder().apply { if (base != null) addQueryParameter("base", base) }.build()
        send(Request.Builder().url(url).header("accept", "application/json").delete(empty()).build())
    }

    suspend fun deleteTask(id: String, base: TaskInput? = null) {
        val body = if (base != null) buildJsonObject { put("base", taskJson(base)) }.toString().toRequestBody(json) else empty()
        send(request("api/tasks/$id").delete(body).build())
    }

    /** Starts a run now; returns its chat. */
    suspend fun runTask(id: String): String =
        WireJson.parseToJsonElement(post("api/tasks/$id/run")).jsonObject.string("sessionId")!!

    suspend fun notes(): List<NoteSummary> =
        WireJson.parseToJsonElement(get("api/notes")).jsonArray.map {
            WireJson.decodeFromJsonElement(NoteSummary.serializer(), it)
        }

    suspend fun note(path: String): Note {
        val url = url("api/notes").newBuilder().addPathSegments(path).build()
        return decode(Note.serializer(), send(Request.Builder().url(url).header("accept", "application/json").get().build()))
    }

    // ------------------------------------------------------------ artifacts

    /** Every artifact (`GET /api/apps/artifacts`). */
    suspend fun artifacts(): List<ArtifactSummary> =
        decode(ArtifactsEnvelope.serializer(), get("api/apps/artifacts")).artifacts

    /** One artifact's detail, with what awaits approval and the chats that worked on it. */
    suspend fun artifact(id: String): ArtifactDetail =
        decode(ArtifactEnvelope.serializer(), get("api/apps/artifacts/$id")).artifact

    /** `data/<name>.json`, with its version as `ETag`; a null body means [known] is still current. */
    suspend fun artifactData(id: String, name: String, known: String? = null): Pair<String?, String?> {
        val request = Request.Builder().url(url("api/apps/artifacts/$id/data/$name")).header("accept", "application/json")
            .apply { if (known != null) header("if-none-match", "\"$known\"") }.get().build()
        return conditionalPair(request)
    }

    /** What the user did on the page, with its version as `ETag`. */
    suspend fun artifactState(id: String, known: String? = null): Pair<String?, String?> {
        val request = Request.Builder().url(url("api/apps/artifacts/$id/state")).header("accept", "application/json")
            .apply { if (known != null) header("if-none-match", "\"$known\"") }.get().build()
        return conditionalPair(request)
    }

    /** Sets one state key; [client] names this device (`X-Kemiri-Assistant-Client`). Returns the new version. */
    suspend fun setArtifactState(id: String, key: String, value: JsonElement?, client: String): String =
        WireJson.parseToJsonElement(
            post("api/apps/artifacts/$id/state/$key", buildJsonObject { put("value", value ?: JsonNull) }, "PUT", mapOf("X-Kemiri-Assistant-Client" to client)),
        ).jsonObject.string("version") ?: ""

    /** A `fetch` the page asked for, made by the server (`POST /<id>/fetch`). */
    suspend fun artifactFetch(id: String, params: JsonObject): String =
        post("api/apps/artifacts/$id/fetch", params)

    /** A runtime error the page reported, kept for `artifact_check`. */
    suspend fun artifactError(id: String, message: String, stack: String?, buildId: String?) {
        post("api/apps/artifacts/$id/errors", buildJsonObject {
            put("message", message)
            if (stack != null) put("stack", stack)
            if (buildId != null) put("buildId", buildId)
        })
    }

    /** Approves hosts, the refresh, or a link host (`POST /<id>/approvals`); returns the detail. */
    suspend fun artifactApprovals(id: String, body: JsonObject): ArtifactDetail =
        decode(ArtifactEnvelope.serializer(), post("api/apps/artifacts/$id/approvals", body)).artifact

    /** Deletes the artifact (its folder moves to the trash). */
    suspend fun deleteArtifact(id: String) {
        send(request("api/apps/artifacts/$id").delete(empty()).build())
    }

    /**
     * A blocking download of a page file the WebView loads (the built frame,
     * a `public/` file, a map tile). The WebView asks on its own background
     * thread, so this cannot be a suspend call.
     */
    fun resource(path: String): ApiResource = client.newCall(
        Request.Builder().url(url(path)).header("accept", "*/*").get().build(),
    ).execute().use { response ->
        if (!response.isSuccessful) throw ApiException(response.code, "HTTP ${response.code}")
        ApiResource(response.code, response.body.bytes(), response.header("content-type"))
    }

    /**
     * What the phone's notifications did, and how its listener is
     * (`ListenerState` on the server); the server ignores what it already
     * has. With no events, the phone only checks in.
     */
    suspend fun sendNotifications(device: String, events: List<NotificationEvent>, listener: String?) {
        post("api/apps/notifications/events", buildJsonObject {
            put("device", device)
            put("events", WireJson.encodeToJsonElement(ListSerializer(NotificationEvent.serializer()), events))
            if (listener != null) put("listener", listener)
        })
    }

    /** The phone's notifications kept on the server, newest first, narrowed by app package or words. */
    suspend fun phoneNotifications(app: String?, text: String?, limit: Int): NotificationList {
        val url = url("api/apps/notifications").newBuilder().apply {
            if (!app.isNullOrEmpty()) addQueryParameter("app", app)
            if (!text.isNullOrBlank()) addQueryParameter("text", text.trim())
            addQueryParameter("limit", limit.toString())
        }.build()
        return decode(NotificationList.serializer(), send(Request.Builder().url(url).header("accept", "application/json").get().build()))
    }

    /** Every reminder: suggestions and those set, soonest first, and the last [history] of the rest. */
    suspend fun reminders(text: String?, history: Int): ReminderList {
        val url = url("api/apps/reminders").newBuilder().apply {
            if (!text.isNullOrBlank()) addQueryParameter("text", text.trim())
            addQueryParameter("history", history.toString())
        }.build()
        return decode(ReminderList.serializer(), send(Request.Builder().url(url).header("accept", "application/json").get().build()))
    }

    /** How many suggestions wait, for the drawer. */
    suspend fun reminderSummary(): ReminderSummary = decode(ReminderSummary.serializer(), get("api/apps/reminders/summary"))

    /** Sets a reminder the user wrote, about [notifications] or none; one set offline has a [clientId] and when it was [madeAt]. */
    suspend fun createReminder(text: String, at: Long, notifications: List<Long>, clientId: String? = null, madeAt: Long? = null): Reminder =
        decode(Reminder.serializer(), post("api/apps/reminders", buildJsonObject {
            put("text", text)
            put("at", at)
            put("notifications", buildJsonArray { notifications.forEach { add(JsonPrimitive(it)) } })
            if (clientId != null) put("clientId", clientId)
            if (madeAt != null) put("madeAt", madeAt)
        }))

    /**
     * Sets a reminder to go off, as it is or with the user's [text] or [at]:
     * accepts a suggestion, changes one set, or sets one from the history again.
     */
    suspend fun setReminder(id: Long, at: Long? = null, text: String? = null, offline: Made? = null): Reminder = reminderAction(id, buildJsonObject {
        put("action", "set")
        if (at != null) put("at", at)
        if (text != null) put("text", text)
        offline?.into(this)
    })

    /** Snoozes a reminder that went off for [minutes], or the server's hour. */
    suspend fun snoozeReminder(id: Long, minutes: Int? = null): Reminder = reminderAction(id, buildJsonObject {
        put("action", "snooze")
        if (minutes != null) put("minutes", minutes)
    })

    suspend fun doneReminder(id: Long, offline: Made? = null): Reminder = reminderAction(id, buildJsonObject {
        put("action", "done")
        offline?.into(this)
    })

    /** Dismisses a suggestion, or cancels a reminder set. */
    suspend fun cancelReminder(id: Long, offline: Made? = null): Reminder = reminderAction(id, buildJsonObject {
        put("action", "cancel")
        offline?.into(this)
    })

    /** A reminder change made offline: when, and the `editedAt` it was made on. */
    data class Made(val madeAt: Long, val base: Long?) {
        fun into(o: JsonObjectBuilder) {
            o.put("madeAt", madeAt)
            if (base != null) o.put("base", base)
        }
    }

    /** Deletes a reminder from the history. */
    suspend fun deleteReminder(id: Long) {
        send(request("api/apps/reminders/$id").delete(empty()).build())
    }

    private suspend fun reminderAction(id: Long, body: JsonObject): Reminder =
        decode(Reminder.serializer(), post("api/apps/reminders/$id", body))

    /**
     * Has the assistant draft a reminder from [notifications], or from the user's
     * words alone, changing [current] as [instruction] says when given;
     * stores nothing.
     */
    suspend fun draftReminder(notifications: List<Long>, current: Pair<String, Long>? = null, instruction: String? = null): DraftResult {
        val body = buildJsonObject {
            put("notifications", buildJsonArray { notifications.forEach { add(JsonPrimitive(it)) } })
            if (current != null) put("current", buildJsonObject { put("text", current.first); put("at", current.second) })
            if (instruction != null) put("instruction", instruction)
        }
        val request = request("api/apps/reminders/drafts").post(body.toString().toRequestBody(json)).build()
        return decode(DraftResult.serializer(), send(request, thinking))
    }

    /** Whether the triage run suggests reminders, and how its last run went. */
    suspend fun triage(): TriageState = decode(TriageState.serializer(), get("api/apps/notifications/triage"))

    suspend fun setTriage(enabled: Boolean, base: Boolean? = null): TriageState =
        decode(TriageState.serializer(), post("api/apps/notifications/triage", buildJsonObject {
            put("enabled", enabled)
            if (base != null) put("base", base)
        }, "PUT"))

    /** The check-ins' settings, today's check-ins and the windows still to come. */
    suspend fun checkins(): CheckinOverview = decode(CheckinOverview.serializer(), get("api/apps/checkins"))

    /** Changes the check-in settings the patch names ([Checkins.patch]); returns the overview. [base], the values changed from offline. */
    suspend fun updateCheckins(patch: JsonObject, base: JsonObject? = null): CheckinOverview =
        decode(CheckinOverview.serializer(), post("api/apps/checkins/settings", if (base != null) JsonObject(patch + ("base" to base)) else patch, "PATCH"))

    /** Changes the settings a patch names (`SettingsPatch` on the server); [base], the values changed from offline. */
    suspend fun patchSettings(patch: JsonObject, base: JsonObject? = null): ServerSettings =
        decode(ServerSettings.serializer(), post("api/settings", if (base != null) JsonObject(patch + ("base" to base)) else patch, "PATCH"))

    /** Sends a check-in now, whatever the plan; returns its chat. */
    suspend fun checkInNow(): String =
        WireJson.parseToJsonElement(post("api/apps/checkins/now")).jsonObject.string("sessionId")!!

    suspend fun transcribe(audio: ByteArray, mimeType: String, engine: String): Transcription {
        val url = url("api/transcribe").newBuilder().addQueryParameter("engine", engine).build()
        val request = Request.Builder().url(url).header("accept", "application/json")
            .post(audio.toRequestBody(mimeType.toMediaType())).build()
        return decode(Transcription.serializer(), send(request))
    }

    // ---------------------------------------------------------------- pairing

    /**
     * The server's public description (`GET /.well-known/kemiri-assistant`, `AUTH.md`):
     * its id and the routes it answers on. Sent no session: pairing checks the
     * id before any token goes to that address.
     */
    suspend fun description(route: HttpUrl): ServerDescription =
        decode(ServerDescription.serializer(), send(request(route, ".well-known/kemiri-assistant").get().build(), anonymous))

    /**
     * Exchanges a pairing token for a session (`POST /api/auth/pair`,
     * `AUTH.md`) and returns what to send as `Authorization: Bearer`: the
     * `set-auth-token` response header, not the body's raw session token,
     * which the bearer plugin does not verify. A token that is wrong, used or
     * expired is a 401; too many tries a 429.
     */
    suspend fun exchange(route: HttpUrl, token: String, deviceName: String): String {
        val body = buildJsonObject {
            put("token", token)
            put("deviceName", deviceName)
        }
        val request = request(route, "api/auth/pair")
            .post(body.toString().toRequestBody(json)).build()
        val response = anonymous.newCall(request).await()
        return withContext(Dispatchers.IO) {
            response.use {
                val text = it.body.string()
                if (!it.isSuccessful) {
                    val error = runCatching { WireJson.parseToJsonElement(text).jsonObject }.getOrNull()
                    throw ApiException(it.code, error?.string("message") ?: "HTTP ${it.code}", payload = error)
                }
                it.header("set-auth-token") ?: throw ApiException(it.code, "The server did not return a session token")
            }
        }
    }

    /**
     * Ends this device's session on the server. better-auth reads a body without
     * a JSON content type as a cross-site form post and refuses it, so [post]
     * always sends `{}` as JSON.
     */
    suspend fun signOut() {
        post("api/auth/sign-out", buildJsonObject {})
    }

    /** The owner's signed-in browsers and phones; this one is marked `current`. */
    suspend fun devices(): List<SignedInDevice> = decode(DeviceList.serializer(), get("api/devices")).devices

    /** Signs another device out. This one signs out with [signOut]. */
    suspend fun revokeDevice(id: String) {
        post("api/devices", buildJsonObject { put("id", id) }, "DELETE")
    }

    suspend fun pushPublicKey(): String =
        (WireJson.parseToJsonElement(get("api/push/unified")).jsonObject.getValue("publicKey") as JsonPrimitive).content

    suspend fun registerUnified(endpoint: String, key: String, auth: String, locale: String, confirm: Boolean) {
        post("api/push/unified", buildJsonObject {
            put("endpoint", endpoint)
            put("keys", buildJsonObject { put("p256dh", key); put("auth", auth) })
            put("locale", locale)
            put("confirm", confirm)
        })
    }

    suspend fun unregisterUnified() {
        post("api/push/unified", buildJsonObject {}, "DELETE")
    }

    suspend fun pushAvailable(): Boolean =
        WireJson.parseToJsonElement(get("api/push/fcm")).jsonObject.bool("enabled") ?: false

    suspend fun registerPush(token: String, locale: String, confirm: Boolean) {
        post("api/push/fcm", buildJsonObject {
            put("token", token)
            put("locale", locale)
            put("confirm", confirm)
        })
    }

    suspend fun unregisterPush(token: String) {
        post("api/push/fcm", buildJsonObject { put("token", token) }, "DELETE")
    }

    /** The chat's event stream: a `snapshot` event, then one `WireEvent` per message. */
    fun events(sessionId: String, listener: EventSourceListener): EventSource =
        EventSources.createFactory(streaming).newEventSource(
            Request.Builder().url(url("api/sessions/$sessionId/events")).header("accept", "text/event-stream").build(),
            listener,
        )

    /** An artifact's event stream: `build`, `data`, `state` and `manifest` (`GET /<id>/events`). */
    fun artifactEvents(id: String, listener: EventSourceListener): EventSource =
        EventSources.createFactory(streaming).newEventSource(
            Request.Builder().url(url("api/apps/artifacts/$id/events")).header("accept", "text/event-stream").build(),
            listener,
        )

    companion object {
        fun normalize(server: String): HttpUrl? {
            val trimmed = server.trim().trimEnd('/')
            val withScheme = if ("://" in trimmed) trimmed else "https://$trimmed"
            return runCatching { "$withScheme/".toHttpUrl() }.getOrNull()
        }
    }
}

private suspend fun Call.await(): Response = suspendCancellableCoroutine { continuation ->
    continuation.invokeOnCancellation { cancel() }
    enqueue(object : Callback {
        override fun onResponse(call: Call, response: Response) = continuation.resume(response)
        override fun onFailure(call: Call, e: IOException) {
            if (!continuation.isCancelled) continuation.resumeWithException(e)
        }
    })
}

@Serializable
data class SkillAccount(val id: String, val label: String, val email: Boolean, val saved: Boolean)
