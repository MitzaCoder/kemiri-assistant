package dev.kemiri.assistant.ui.artifacts

import dev.kemiri.assistant.data.ApiException
import dev.kemiri.assistant.data.WireJson
import dev.kemiri.assistant.data.long
import dev.kemiri.assistant.data.obj
import dev.kemiri.assistant.data.string
import dev.kemiri.assistant.offline.ArtifactCache
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import kotlinx.serialization.json.contentOrNull

/**
 * The host side of the bridge (`docs/ARTIFACTS.md`, "The bridge"): JSON
 * requests on a `MessagePort`, replies and events back. Nothing else
 * reaches the page: no JavaScript interface, no file or content access.
 *
 * [host] does the work, so this class is only wire handling and can be
 * tested without a WebView. [send] posts one JSON string to the page.
 */
class ArtifactBridge(
    private val artifactId: String,
    private val client: String,
    private val host: Host,
    private val scope: CoroutineScope,
    private val send: (String) -> Unit,
) {
    /** What the bridge needs from the app; the viewer implements it. */
    interface Host {
        suspend fun data(id: String, name: String): Pair<JsonElement, String>
        suspend fun state(id: String): Pair<JsonObject, String>
        suspend fun setState(id: String, key: String, value: JsonElement?, client: String): String
        suspend fun fetch(id: String, params: JsonObject): JsonObject
        suspend fun reportError(id: String, message: String, stack: String?)
        fun ask(id: String, text: String)
        fun open(id: String, url: String)
        /** The server refused a fetch: [retry] sends the same request again, once the user allows the host. */
        fun notApproved(id: String, hostName: String, retry: () -> Unit)
    }

    /** Handles one request from the page. */
    fun handle(text: String) {
        val request = runCatching { WireJson.parseToJsonElement(text).let { it as? JsonObject } }.getOrNull() ?: return
        val id = request.long("id") ?: return
        val method = request.string("method") ?: return
        val params = request.obj("params") ?: JsonObject(emptyMap())
        scope.launch {
            try {
                when (method) {
                    "data.get" -> {
                        val name = params.string("name") ?: return@launch fail(id, "bad-request", "name is missing")
                        if (!ArtifactCache.KEY.matches(name)) return@launch fail(id, "bad-request", "bad name")
                        val (value, version) = host.data(artifactId, name)
                        reply(id, buildJsonObject { put("value", value); put("version", version) })
                    }
                    "state.getAll" -> {
                        val (values, version) = host.state(artifactId)
                        reply(id, buildJsonObject { put("values", values); put("version", version) })
                    }
                    "state.set" -> {
                        val key = params.string("key") ?: return@launch fail(id, "bad-request", "key is missing")
                        if (!ArtifactCache.KEY.matches(key)) return@launch fail(id, "bad-request", "bad key")
                        val version = host.setState(artifactId, key, params["value"], client)
                        reply(id, buildJsonObject { put("version", version) })
                    }
                    "fetch" -> {
                        val url = params.string("url") ?: return@launch fail(id, "bad-request", "url is missing")
                        if (!url.startsWith("https://")) return@launch fail(id, "bad-request", "only https")
                        reply(id, host.fetch(artifactId, params))
                    }
                    "ask" -> {
                        val text = params.string("text")?.take(4000) ?: ""
                        if (text.isBlank()) return@launch fail(id, "bad-request", "Nothing to ask")
                        host.ask(artifactId, text)
                        reply(id, JsonObject(emptyMap()))
                    }
                    "open" -> {
                        val url = params.string("url") ?: return@launch fail(id, "bad-request", "url is missing")
                        if (!url.startsWith("http://") && !url.startsWith("https://"))
                            return@launch fail(id, "bad-request", "Only http and https links open")
                        host.open(artifactId, url)
                        reply(id, JsonObject(emptyMap()))
                    }
                    "error" -> {
                        host.reportError(artifactId, params.string("message") ?: "", params.string("stack"))
                        reply(id, JsonObject(emptyMap()))
                    }
                    else -> fail(id, "unknown-method", "Unknown method: $method")
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val payload = (e as? ApiException)?.payload
                val notApproved = (payload?.get("error") as? JsonPrimitive)?.contentOrNull == "not-approved"
                if (notApproved) {
                    val refused = (payload?.get("host") as? JsonPrimitive)?.contentOrNull ?: ""
                    host.notApproved(artifactId, refused) { handle(text) }
                    fail(id, "not-approved", e.message ?: "not approved", "host" to JsonPrimitive(refused))
                } else {
                    val code = when {
                        e is ApiException && e.message == "read-only" -> "read-only"
                        e is ApiException && e.status == 0 -> "offline"
                        else -> "server"
                    }
                    fail(id, code, e.message ?: e.javaClass.simpleName)
                }
            }
        }
    }

    /** An event from the host: `data.changed`, `state.changed`, `theme`, `online`. */
    fun event(name: String, data: JsonObject) {
        send(buildJsonObject { put("event", name); put("data", data) }.toString())
    }

    private fun reply(id: Long, result: JsonObject) {
        send(buildJsonObject { put("id", id); put("result", result) }.toString())
    }

    private fun fail(id: Long, code: String, message: String, vararg extra: Pair<String, JsonElement>) {
        send(buildJsonObject {
            put("id", id)
            putJsonObject("error") {
                put("code", code)
                put("message", message)
                for ((key, value) in extra) put(key, value)
            }
        }.toString())
    }
}
