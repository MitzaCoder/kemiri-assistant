package dev.kemiri.assistant.offline

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.kemiri.assistant.data.ApiException
import dev.kemiri.assistant.data.ApiResource
import dev.kemiri.assistant.data.ArtifactDetail
import dev.kemiri.assistant.data.ArtifactDataFile
import dev.kemiri.assistant.data.ArtifactEnvelope
import dev.kemiri.assistant.data.ArtifactOfflineSummary
import dev.kemiri.assistant.data.ArtifactPublicFile
import dev.kemiri.assistant.data.AssistantApi
import dev.kemiri.assistant.data.WireJson
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * The artifact files the phone keeps (`docs/ARTIFACTS.md`, "Offline"): the
 * list, each detail, the built page and the files it shows, the last reply
 * of each `fetch`, and the page's `data/` and `state/`. Every file is a
 * relative name built here (a hash for a page path), written through a
 * temporary file, so a crash leaves the old copy.
 */
class ArtifactCache(private val dir: File) {
    fun bytes(name: String): ByteArray? = file(name)?.takeIf { it.isFile }?.let { runCatching { it.readBytes() }.getOrNull() }

    fun text(name: String): String? = bytes(name)?.toString(Charsets.UTF_8)

    fun put(name: String, bytes: ByteArray) {
        val file = file(name) ?: return
        file.parentFile?.mkdirs()
        val tmp = File(file.parentFile, "${file.name}.${Thread.currentThread().id}.tmp")
        tmp.writeBytes(bytes)
        if (!tmp.renameTo(file)) {
            file.delete()
            if (!tmp.renameTo(file)) tmp.delete()
        }
    }

    fun putText(name: String, text: String) = put(name, text.toByteArray())

    fun drop(name: String) {
        file(name)?.delete()
    }

    /** Leaves the details, data and state of artifacts gone from the server (page files are keyed by path). */
    fun keepOnly(ids: Set<String>) {
        File(dir, "details").list()?.forEach { name ->
            if (name.endsWith(".json") && name.removeSuffix(".json") !in ids) drop("details/$name")
        }
        File(dir, "data").list()?.forEach { id -> if (id !in ids) File(dir, "data/$id").deleteRecursively() }
        File(dir, "state").list()?.forEach { name ->
            val id = name.removeSuffix(".version").removeSuffix(".json")
            if (id !in ids) drop("state/$name")
        }
    }

    /** The ids with a kept offline manifest (what the phone prefetched). */
    fun offlineIds(): Set<String> = File(dir, "offline").list()
        ?.filter { it.endsWith(".json") }
        ?.map { it.removeSuffix(".json") }
        ?.toSet() ?: emptySet()

    fun size(): Long = dir.walkTopDown().filter { it.isFile }.sumOf { it.length() }

    fun clear() = dir.deleteRecursively()

    private fun file(name: String): File? {
        if (!safe(name)) return null
        return File(dir, name)
    }

    companion object {
        const val LIST = "list.json"

        fun detail(id: String) = "details/$id.json"
        fun resource(path: String) = "resources/${hash(path)}"
        fun resourceMeta(path: String) = "resources/${hash(path)}.type"
        fun fetch(id: String, key: String) = "fetch/${hash("$id\n$key")}"
        fun data(id: String, name: String) = "data/$id/${hash(name)}"
        fun dataVersion(id: String, name: String) = "data/$id/${hash(name)}.version"
        fun state(id: String) = "state/$id.json"
        fun offline(id: String) = "offline/$id.json"

        /** A key from the page: `[A-Za-z0-9._-]`, up to 64 (`docs/ARTIFACTS.md`). */
        val KEY = Regex("^[A-Za-z0-9._-]{1,64}$")

        fun hash(value: String): String =
            MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") { "%02x".format(it) }

        private fun safe(name: String): Boolean =
            name.isNotEmpty() && !name.startsWith("/") && name.split('/').none { it.isEmpty() || it == "." || it == ".." }
    }
}

/** The phone's copy of the artifacts, so the list and viewer work offline (`docs/ARTIFACTS.md`). */
class Artifacts(
    private val cache: ArtifactCache,
    private val api: AssistantApi,
    private val online: () -> Boolean,
) {
    /** The list, or null before it has been read. Each entry carries what to prefetch for offline. */
    var list by mutableStateOf<List<ArtifactOfflineSummary>?>(null)
        private set

    private val details = mutableStateMapOf<String, ArtifactDetail>()

    /** One prefetch at a time: the sync and a screen opening can both ask. */
    private val refreshing = Mutex()

    /** Why the last refresh failed. */
    var error by mutableStateOf<String?>(null)
        private set

    /** The list the server hands out as the `artifacts` dataset; the dataset itself is kept by `Offline`. */
    fun putList(fetched: List<ArtifactOfflineSummary>) {
        list = fetched
    }

    /** One artifact's detail, from memory or the phone's copy; null when there is none. */
    fun detail(id: String): ArtifactDetail? = details[id] ?: cache.text(ArtifactCache.detail(id))?.let { text ->
        runCatching { WireJson.decodeFromString(ArtifactEnvelope.serializer(), text).artifact }.getOrNull()?.also { details[id] = it }
    }

    private fun put(detail: ArtifactDetail) {
        details[detail.id] = detail
        cache.putText(ArtifactCache.detail(detail.id), WireJson.encodeToString(ArtifactEnvelope.serializer(), ArtifactEnvelope(detail)))
    }

    /**
     * Brings each artifact's detail whose build changed, and keeps for offline
     * what the server's manifest says: the frame by its build id, each data
     * and `public/` file by its version, and the state. The list itself comes
     * as the `artifacts` dataset (`Offline`); false when the server is out of
     * reach.
     */
    suspend fun refresh(): Boolean = refreshing.withLock { refreshOnce() }

    private suspend fun refreshOnce(): Boolean {
        val known = list ?: return false
        if (!online()) return false
        return try {
            for (summary in known) {
                val detail = details[summary.id] ?: detail(summary.id)
                if (detail == null || detail.build?.id != summary.build?.id || detail.updatedAt != summary.updatedAt) {
                    runCatching { api.artifact(summary.id) }.onSuccess(::put)
                }
            }
            withContext(Dispatchers.IO) {
                for (summary in known) {
                    if (summary.offline && summary.build?.ok == true) prefetchOffline(summary)
                    else dropOffline(summary.id)
                }
                // Anything the server no longer lists: forget it.
                for (id in cache.offlineIds() - known.map { it.id }.toSet()) dropOffline(id)
            }
            cache.keepOnly(known.map { it.id }.toSet())
            error = null
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: e.javaClass.simpleName
            false
        }
    }

    /** Records an approval's answer, which the approvals route returns as the new detail. */
    suspend fun approve(id: String, body: JsonObject): ArtifactDetail {
        val detail = api.artifactApprovals(id, body)
        put(detail)
        return detail
    }

    /** A frame path as the server and the local origin both name it (served with a trailing slash locally). */
    private fun framePath(id: String) = "/api/apps/artifacts/$id/frame/"

    /** A `public/` file as the server and the local origin both name it: the manifest path is relative. */
    private fun publicPath(id: String, path: String) = "/api/apps/artifacts/$id/frame/public/$path"

    /** What the phone keeps of an artifact for offline, by build, data, public and state versions. */
    private fun keptOffline(id: String): KeptOffline =
        cache.text(ArtifactCache.offline(id))?.let { runCatching { WireJson.decodeFromString(KeptOffline.serializer(), it) }.getOrNull() } ?: KeptOffline()

    private fun putKept(id: String, kept: KeptOffline) =
        cache.putText(ArtifactCache.offline(id), WireJson.encodeToString(KeptOffline.serializer(), kept))

    /**
     * Keeps an artifact's page, data, `public/` files and state, fetching only
     * what its versions changed, and drops what the manifest no longer names.
     */
    private suspend fun prefetchOffline(summary: ArtifactOfflineSummary) {
        val id = summary.id
        val kept = keptOffline(id)
        val plan = artifactOfflinePlan(
            kept = kept,
            summary = summary,
            frameCached = cache.bytes(ArtifactCache.resource(framePath(id))) != null,
            cachedData = summary.data.mapNotNull { it.name.takeIf { name -> cache.text(ArtifactCache.data(id, name)) != null } }.toSet(),
            cachedPublic = summary.public.mapNotNull { it.path.takeIf { path -> cache.bytes(ArtifactCache.resource(publicPath(id, path))) != null } }.toSet(),
            stateCached = cache.text(ArtifactCache.state(id)) != null,
        )

        var build = kept.build
        if (plan.frame != null && fetchResource(framePath(id))) build = plan.frame

        val data = LinkedHashMap(plan.keepData)
        for (file in plan.data) if (!fetchData(id, file.name, file.version)) data.remove(file.name)
        for (name in plan.dropData) {
            cache.drop(ArtifactCache.data(id, name))
            cache.drop(ArtifactCache.dataVersion(id, name))
        }

        val public = LinkedHashMap(plan.keepPublic)
        for (file in plan.public) if (!fetchResource(publicPath(id, file.path))) public.remove(file.path)
        for (path in plan.dropPublic) {
            cache.drop(ArtifactCache.resource(publicPath(id, path)))
            cache.drop(ArtifactCache.resourceMeta(publicPath(id, path)))
        }

        var stateVersion = kept.stateVersion
        if (plan.state != null && fetchState(id, plan.state)) stateVersion = plan.state

        putKept(id, KeptOffline(build, data, public, stateVersion))
    }

    /** Drops everything kept for one artifact's offline page (its detail stays, for the viewer). */
    private fun dropOffline(id: String) {
        val kept = keptOffline(id)
        cache.drop(ArtifactCache.resource(framePath(id)))
        cache.drop(ArtifactCache.resourceMeta(framePath(id)))
        for (name in kept.data.keys) {
            cache.drop(ArtifactCache.data(id, name))
            cache.drop(ArtifactCache.dataVersion(id, name))
        }
        for (path in kept.public.keys) {
            cache.drop(ArtifactCache.resource(publicPath(id, path)))
            cache.drop(ArtifactCache.resourceMeta(publicPath(id, path)))
        }
        cache.drop(ArtifactCache.offline(id))
    }

    /** Fetches a page file from the server into the cache; false when it could not (out of reach/refused). */
    private fun fetchResource(path: String): Boolean = try {
        val fetched = api.resource(if (path != "/" && path.endsWith("/")) path.dropLast(1) else path)
        cache.put(ArtifactCache.resource(path), fetched.bytes)
        fetched.contentType?.let { cache.putText(ArtifactCache.resourceMeta(path), it) }
        true
    } catch (e: IOException) {
        false
    }

    /** Fetches one data file, by [version]; false when it could not. */
    private suspend fun fetchData(id: String, name: String, version: String): Boolean = try {
        val known = version.takeIf { cache.text(ArtifactCache.data(id, name)) != null }
        val (body, etag) = api.artifactData(id, name, known)
        if (body != null) {
            cache.putText(ArtifactCache.data(id, name), body)
            cache.putText(ArtifactCache.dataVersion(id, name), etag?.trim('"') ?: version)
        }
        true
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        false
    }

    /** Fetches the page's state, by [version]; false when it could not. */
    private suspend fun fetchState(id: String, version: String): Boolean = try {
        val known = version.takeIf { cache.text(ArtifactCache.state(id)) != null }
        val (body, etag) = api.artifactState(id, known)
        if (body != null) {
            val parsed = WireJson.parseToJsonElement(body).let { runCatching { it as JsonObject }.getOrNull() } ?: JsonObject(emptyMap())
            val values = (parsed["values"] as? JsonObject) ?: parsed
            val stored = (parsed["version"] as? JsonPrimitive)?.content ?: etag?.trim('"') ?: version
            cache.putText(ArtifactCache.state(id), WireJson.encodeToString(JsonObject.serializer(), values))
            cache.putText("${ArtifactCache.state(id)}.version", stored)
        }
        true
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        false
    }

    /** Sets a state key; the new version, or an error (read-only offline). */
    suspend fun setState(id: String, key: String, value: JsonElement?, client: String): String {
        if (!online()) throw ApiException(0, "read-only")
        val version = api.setArtifactState(id, key, value, client)
        val current = state(id).first.toMutableMap()
        if (value == null) current.remove(key) else current[key] = value
        cache.putText(ArtifactCache.state(id), WireJson.encodeToString(JsonObject.serializer(), JsonObject(current)))
        return version
    }

    /** The page's `data/<name>.json`, parsed, with its version. Falls back to the phone's copy. */
    suspend fun data(id: String, name: String): Pair<JsonElement, String> {
        var failure: Exception? = null
        if (online()) {
            try {
                val (body, etag) = api.artifactData(id, name, cache.text(ArtifactCache.dataVersion(id, name)))
                if (body != null) {
                    val version = etag?.trim('"') ?: ""
                    cache.putText(ArtifactCache.data(id, name), body)
                    cache.putText(ArtifactCache.dataVersion(id, name), version)
                    return WireJson.parseToJsonElement(body) to version
                }
                // 304: the phone's copy below is still current.
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                failure = e
            }
        }
        val cached = cache.text(ArtifactCache.data(id, name)) ?: throw (failure ?: ApiException(0, "offline"))
        return WireJson.parseToJsonElement(cached) to (cache.text(ArtifactCache.dataVersion(id, name)) ?: "")
    }

    /** What the user did on the page, with its version. Offline with nothing kept, an empty state. */
    suspend fun state(id: String): Pair<JsonObject, String> {
        val cached = cache.text(ArtifactCache.state(id))?.let { runCatching { WireJson.parseToJsonElement(it) as JsonObject }.getOrNull() }
        val cachedVersion = cache.text("${ArtifactCache.state(id)}.version") ?: ""
        if (!online()) return (cached ?: JsonObject(emptyMap())) to cachedVersion
        try {
            val (body, etag) = api.artifactState(id, cachedVersion.takeIf { it.isNotEmpty() })
            if (body != null) {
                val parsed = WireJson.parseToJsonElement(body).let { runCatching { it as JsonObject }.getOrNull() } ?: JsonObject(emptyMap())
                val values = (parsed["values"] as? JsonObject) ?: parsed
                val version = (parsed["version"] as? JsonPrimitive)?.content ?: etag?.trim('"') ?: ""
                cache.putText(ArtifactCache.state(id), WireJson.encodeToString(JsonObject.serializer(), values))
                cache.putText("${ArtifactCache.state(id)}.version", version)
                return values to version
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (cached != null) return cached to cachedVersion
            throw e
        }
        return (cached ?: JsonObject(emptyMap())) to cachedVersion
    }

    /**
     * A `fetch` the page asked for, made by the server and kept per request;
     * offline, or when the upstream fails, the last reply comes back with
     * `cached: true`. `not-approved` is passed on, for the host to ask.
     */
    suspend fun fetch(id: String, params: JsonObject): JsonObject {
        val key = fetchKey(params)
        var failure: Exception? = null
        if (online()) {
            try {
                val body = api.artifactFetch(id, params)
                val obj = WireJson.parseToJsonElement(body).jsonObject()
                cache.putText(ArtifactCache.fetch(id, key), body)
                return obj
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiException) {
                // The user has not approved this host: the host asks, never a stored reply.
                if (e.payload?.get("error")?.let { (it as? JsonPrimitive)?.content } == "not-approved") throw e
                failure = e
            } catch (e: IOException) {
                failure = e
            }
        }
        val cached = cache.text(ArtifactCache.fetch(id, key)) ?: throw (failure ?: ApiException(0, "offline"))
        return buildJsonObject {
            WireJson.parseToJsonElement(cached).jsonObject().forEach { (k, v) -> put(k, v) }
            put("cached", JsonPrimitive(true))
        }
    }

    /** Reports a runtime error the page hit, for `artifact_check`. Nothing when out of reach. */
    suspend fun reportError(id: String, message: String, stack: String?, buildId: String?) {
        if (!online()) return
        runCatching { api.artifactError(id, message, stack, buildId) }
    }

    /**
     * A page file the WebView loads: the server's when it answers, else the
     * phone's copy. Blocking, as the WebView asks on its own thread. The
     * frame is served here with a trailing slash (so its relative `public/`
     * URLs resolve) but fetched from the server without one.
     */
    fun resource(path: String): ApiResource? {
        val server = if (path != "/" && path.endsWith("/")) path.dropLast(1) else path
        if (online()) {
            try {
                val fetched = api.resource(server)
                // Keep a good copy for offline; never keep a refusal or an error body.
                if (fetched.status in 200..299) {
                    cache.put(ArtifactCache.resource(path), fetched.bytes)
                    fetched.contentType?.let { cache.putText(ArtifactCache.resourceMeta(path), it) }
                }
                return fetched
            } catch (e: IOException) {
                // Out of reach, or refused: the phone's copy below.
            }
        }
        val bytes = cache.bytes(ArtifactCache.resource(path)) ?: return null
        return ApiResource(200, bytes, cache.text(ArtifactCache.resourceMeta(path))?.ifEmpty { null })
    }

    private fun fetchKey(params: JsonObject): String = params.toString()
}

/** What the phone has kept of an artifact's offline page, by version. */
@Serializable
data class KeptOffline(
    val build: String = "",
    val data: Map<String, String> = emptyMap(),
    val public: Map<String, String> = emptyMap(),
    val stateVersion: String = "",
)

/** What a prefetch still has to fetch, and what it should drop. */
data class OfflinePlan(
    val frame: String?,
    val data: List<ArtifactDataFile>,
    val keepData: Map<String, String>,
    val dropData: Set<String>,
    val public: List<ArtifactPublicFile>,
    val keepPublic: Map<String, String>,
    val dropPublic: Set<String>,
    val state: String?,
)

/**
 * What an artifact's prefetch has to do, given what the phone has and what
 * the server lists: fetch the frame when its build changed, each data file
 * and `public/` file when its version changed, the state when `stateVersion`
 * changed, and drop what the manifest no longer names.
 */
fun artifactOfflinePlan(
    kept: KeptOffline,
    summary: ArtifactOfflineSummary,
    frameCached: Boolean,
    cachedData: Set<String>,
    cachedPublic: Set<String>,
    stateCached: Boolean,
): OfflinePlan {
    val build = summary.build?.takeIf { it.ok && summary.offline }?.id?.takeIf { it.isNotEmpty() }
    val data = summary.data.filter { it.version != kept.data[it.name] || it.name !in cachedData }
    val keepData = summary.data.associate { it.name to it.version }
    val public = summary.public.filter { it.version != kept.public[it.path] || it.path !in cachedPublic }
    val keepPublic = summary.public.associate { it.path to it.version }
    val state = summary.stateVersion.takeIf { it.isNotEmpty() && (kept.stateVersion != it || !stateCached) }
    return OfflinePlan(
        frame = build?.takeIf { !frameCached || kept.build != it },
        data = data,
        keepData = keepData,
        dropData = kept.data.keys - keepData.keys,
        public = public,
        keepPublic = keepPublic,
        dropPublic = kept.public.keys - keepPublic.keys,
        state = state,
    )
}

private fun kotlinx.serialization.json.JsonElement.jsonObject(): JsonObject =
    runCatching { this as JsonObject }.getOrNull() ?: JsonObject(emptyMap())
