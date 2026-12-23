package dev.kemiri.assistant.ui.artifacts

import android.annotation.SuppressLint
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.WebMessage
import android.webkit.WebMessagePort
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import dev.kemiri.assistant.data.AssistantApi
import dev.kemiri.assistant.data.WireJson
import dev.kemiri.assistant.data.string
import dev.kemiri.assistant.offline.Artifacts
import dev.kemiri.assistant.ui.ArtifactDebug
import java.io.ByteArrayInputStream
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import okhttp3.Response
import okhttp3.sse.EventSource
import okhttp3.sse.EventSourceListener

/** Where the page is served from: a real HTTPS origin whose paths mirror the server's (`docs/ARTIFACTS.md`). */
const val ARTIFACT_ORIGIN = "https://appassets.androidplatform.net"
private const val ORIGIN_HOST = "appassets.androidplatform.net"
private const val PATH_PREFIX = "/api/apps/artifacts/"

/**
 * The artifact's page, in a WebView on a local origin that mirrors the
 * server's `/api/apps/artifacts/…` paths, so the page's root-relative URLs
 * (its `public/` files, the map tiles) resolve online and offline. Every
 * other request and every navigation is refused. The page goes through the
 * bridge for everything else; there is no JavaScript interface and no file
 * or content access (`docs/ARTIFACTS.md`, "Threat model").
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun ArtifactWebView(
    id: String,
    title: String,
    buildId: String,
    online: Boolean,
    readOnly: Boolean,
    dark: Boolean,
    artifacts: Artifacts,
    api: AssistantApi,
    device: String,
    onAsk: (String) -> Unit,
    onOpen: (String) -> Unit,
    onNotApproved: (host: String, retry: () -> Unit) -> Unit,
    modifier: Modifier = Modifier,
) {
    ArtifactDebug.count("recompose.webview")
    val scope = rememberCoroutineScope()
    val state = remember(id) { WebViewHolder() }
    val port = remember { AtomicReference<WebMessagePort?>(null) }
    val main = remember { Handler(Looper.getMainLooper()) }
    val currentTitle = rememberUpdatedState(title)
    val currentOnline = rememberUpdatedState(online)
    val currentReadOnly = rememberUpdatedState(readOnly)
    val currentDark = rememberUpdatedState(dark)
    val ask = rememberUpdatedState(onAsk)
    val open = rememberUpdatedState(onOpen)
    val notApproved = rememberUpdatedState(onNotApproved)
    val currentDevice = rememberUpdatedState(device)
    val bridge = remember(id, device, scope, artifacts) {
        ArtifactBridge(id, device, hostFor(artifacts, ask, open, notApproved), scope) { json ->
            main.post { port.get()?.postMessage(WebMessage(json)) }
        }
    }

    AndroidView(
        factory = { context ->
            ArtifactDebug.count("webview.create")
            WebView(context).apply {
                state.view = this
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = false
                settings.databaseEnabled = false
                settings.allowFileAccess = false
                settings.allowContentAccess = false
                settings.javaScriptCanOpenWindowsAutomatically = false
                settings.setSupportMultipleWindows(false)
                settings.setGeolocationEnabled(false)
                settings.saveFormData = false
                setBackgroundColor(android.graphics.Color.TRANSPARENT)
                // The screen is a Haze source (`App.kt`), recorded into a layer every frame while
                // the aurora moves. Drawn that way, the WebView dropped tiles on alternate frames
                // (the page flickered, idle or scrolling); rendered into its own layer it is drawn
                // whole each time.
                setLayerType(android.view.View.LAYER_TYPE_HARDWARE, null)
                isVerticalScrollBarEnabled = true
                webViewClient = object : WebViewClient() {
                    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                        if (request.method != "GET") return refused("Method not allowed")
                        val url = request.url
                        if (url.scheme != "https" || url.host != ORIGIN_HOST) return refused("Outside the artifact origin")
                        val path = url.encodedPath ?: return refused("Bad path")
                        if (!allowedPath(path)) return refused("Not an artifact path")
                        // A remote image names its URL in the query; the server fetches it.
                        val resource = artifacts.resource(serverResourcePath(path, url.encodedQuery)) ?: return notFound()
                        return WebResourceResponse(
                            mimeType(path, resource.contentType),
                            null,
                            resource.status.coerceAtLeast(200),
                            "OK",
                            emptyMap(),
                            ByteArrayInputStream(resource.bytes),
                        )
                    }

                    // The page opens links through the bridge; no navigation leaves the frame.
                    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

                    override fun onPageFinished(view: WebView, url: String) {
                        attachChannel(view, bridge, port, currentTitle, currentOnline, currentReadOnly, currentDark, id)
                    }
                }
                loadUrl("$ARTIFACT_ORIGIN$PATH_PREFIX$id/frame/")
            }
        },
        update = { view ->
            ArtifactDebug.count("webview.update")
            // A new build reloads; the theme and going offline/online are events.
            if (state.buildId != null && state.buildId != buildId && buildId.isNotEmpty()) {
                ArtifactDebug.count("webview.reload")
                view.reload()
            }
            state.buildId = buildId
            if (state.attached) {
                if (state.online != online || state.readOnly != readOnly) {
                    bridge.event("online", buildJsonObject { put("online", online); put("readOnly", readOnly) })
                }
                if (state.dark != dark) bridge.event("theme", buildJsonObject { put("mode", if (dark) "dark" else "light") })
            }
            state.online = online
            state.readOnly = readOnly
            state.dark = dark
        },
        modifier = modifier,
    )

    LaunchedEffect(Unit) { state.attached = true }

    // The server's events: a new build (or a manifest) reloads the page; data and state changes go to it, and a rebuild with the same id is ignored.
    LaunchedEffect(id, artifacts) {
        while (isActive) {
            val done = CompletableDeferred<Unit>()
            val source = api.artifactEvents(id, object : EventSourceListener() {
                override fun onEvent(eventSource: EventSource, id: String?, type: String?, data: String) {
                    val event = type ?: return
                    val payload = runCatching { WireJson.parseToJsonElement(data) as JsonObject }.getOrNull() ?: JsonObject(emptyMap())
                    when (event) {
                        "build" -> {
                            // Reload only for a build the page is not already showing: a rebuild
                            // that produced the same page (same id) must not reload it, or a
                            // redundant event would make the page refresh in a loop.
                            val build = payload.string("id")
                            if (reloadsFor(state.buildId, build)) {
                                state.buildId = build
                                state.view?.post { state.view?.reload() }
                            }
                        }
                        "manifest" -> state.view?.post { state.view?.reload() }
                        "data" -> bridge.event("data.changed", payload)
                        "state" -> if (!dropsOwnEcho(payload.string("by"), currentDevice.value))
                            bridge.event("state.changed", payload)
                    }
                }

                override fun onFailure(eventSource: EventSource, t: Throwable?, response: Response?) { done.complete(Unit) }

                override fun onClosed(eventSource: EventSource) { done.complete(Unit) }
            })
            try {
                done.await()
            } finally {
                source.cancel()
            }
            delay(5_000)
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            port.getAndSet(null)?.close()
            state.view?.destroy()
            state.view = null
        }
    }
}

/** What the host side of the bridge does, reading the current callbacks. */
private fun hostFor(
    artifacts: Artifacts,
    ask: androidx.compose.runtime.State<(String) -> Unit>,
    open: androidx.compose.runtime.State<(String) -> Unit>,
    notApproved: androidx.compose.runtime.State<(String, () -> Unit) -> Unit>,
) = object : ArtifactBridge.Host {
    override suspend fun data(id: String, name: String) = artifacts.data(id, name)

    override suspend fun state(id: String) = artifacts.state(id)

    override suspend fun setState(id: String, key: String, value: kotlinx.serialization.json.JsonElement?, client: String) =
        artifacts.setState(id, key, value, client)

    override suspend fun fetch(id: String, params: JsonObject) = artifacts.fetch(id, params)

    override suspend fun reportError(id: String, message: String, stack: String?) = artifacts.reportError(id, message, stack, null)

    override fun ask(id: String, text: String) = ask.value(text)

    override fun open(id: String, url: String) = open.value(url)

    override fun notApproved(id: String, hostName: String, retry: () -> Unit) = notApproved.value(hostName, retry)
}

private class WebViewHolder {
    var view: WebView? = null
    var buildId: String? = null
    var attached = false
    var online = true
    var readOnly = false
    var dark = false
}

/**
 * Whether a `state` event's `by` names this device: the bridge sent that write
 * itself, so forwarding it back would replace the page's value (and re-derive
 * everything it shows) for nothing. An event with no `by` is the assistant editing
 * the state, which the page must see.
 */
internal fun dropsOwnEcho(by: String?, device: String): Boolean = !by.isNullOrEmpty() && by == device

/**
 * Whether a `build` event means the page must reload: only a new build does,
 * one whose id differs from the build the page already shows. A rebuild that
 * produced the same page (the server announces the same id) leaves it as it
 * is, so a redundant event cannot make the page refresh.
 */
internal fun reloadsFor(current: String?, build: String?): Boolean =
    !build.isNullOrEmpty() && build != current

/** Binds a fresh `MessagePort` to the page and sends the init message. */
private fun attachChannel(
    view: WebView,
    bridge: ArtifactBridge,
    port: AtomicReference<WebMessagePort?>,
    title: androidx.compose.runtime.State<String>,
    online: androidx.compose.runtime.State<Boolean>,
    readOnly: androidx.compose.runtime.State<Boolean>,
    dark: androidx.compose.runtime.State<Boolean>,
    id: String,
) {
    port.getAndSet(null)?.close()
    ArtifactDebug.count("bridge.init")
    val ports = view.createWebMessageChannel()
    val local = ports[0]
    val remote = ports[1]
    port.set(local)
    local.setWebMessageCallback(object : WebMessagePort.WebMessageCallback() {
        override fun onMessage(port: WebMessagePort, message: WebMessage) {
            message.data?.let(bridge::handle)
        }
    })
    val init = buildJsonObject {
        put("kemiriAssistant", "init")
        put("version", 1)
        putJsonObject("artifact") {
            put("id", id)
            put("title", title.value)
        }
        putJsonObject("theme") { put("mode", if (dark.value) "dark" else "light") }
        put("online", online.value)
        put("readOnly", readOnly.value)
        // Android's WebView MessagePort carries only strings, not structured objects.
        put("transport", "string")
    }
    view.postWebMessage(WebMessage(init.toString(), arrayOf(remote)), Uri.parse(ARTIFACT_ORIGIN))
}

/**
 * Only the frame and its files, the map tiles and the image proxy are
 * served; the rest is refused. The image proxy is GET-only, checked by the
 * WebView client before this; the query it carries is handled by
 * [serverResourcePath].
 */
internal fun allowedPath(path: String): Boolean {
    if (!path.startsWith(PATH_PREFIX)) return false
    val rest = path.removePrefix(PATH_PREFIX)
    if (rest.startsWith("tiles/")) return true
    val id = rest.substringBefore('/')
    if (id.isEmpty()) return false
    // A remote image: the server fetches it from an approved host and keeps it for offline.
    if (rest == "$id/image") return true
    if (!rest.startsWith("$id/frame")) return false
    return rest.removePrefix("$id/frame").let { tail -> tail.isEmpty() || tail == "/" || tail.startsWith("/") }
}

/**
 * The server path for a local-origin request: its path plus its query. A
 * remote image carries the URL there (`/image?url=…`), so the query must not
 * be dropped; the frame and its files have none.
 */
internal fun serverResourcePath(path: String, query: String?): String =
    if (query.isNullOrEmpty()) path else "$path?$query"

/**
 * The `public/` path when [url] is one of [id]'s own files on the local
 * origin (what the page's runtime resolves `open(asset(…))` to); null
 * otherwise. Such a file is shown in the app, not handed to the browser.
 */
internal fun artifactOwnPublicPath(url: String, id: String): String? {
    val uri = runCatching { java.net.URI(url) }.getOrNull() ?: return null
    if (uri.scheme != "https" || uri.host != ORIGIN_HOST) return null
    val path = uri.rawPath ?: return null
    val prefix = "${PATH_PREFIX}$id/frame/public/"
    if (!path.startsWith(prefix)) return null
    return path.removePrefix(prefix).takeIf { it.isNotEmpty() }
}

/** The content type: the server's, else from the path. */
internal fun mimeType(path: String, serverType: String?): String {
    serverType?.substringBefore(';')?.trim()?.takeIf { it.isNotEmpty() }?.let { return it }
    if (path.endsWith("/frame/") || path.endsWith("/frame")) return "text/html"
    return when (path.substringAfterLast('.', "").lowercase()) {
        "html", "htm" -> "text/html"
        "js", "mjs" -> "application/javascript"
        "css" -> "text/css"
        "json" -> "application/json"
        "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"
        "gif" -> "image/gif"
        "webp" -> "image/webp"
        "svg" -> "image/svg+xml"
        "ico" -> "image/x-icon"
        "pdf" -> "application/pdf"
        "woff2" -> "font/woff2"
        "woff" -> "font/woff"
        "ttf" -> "font/ttf"
        "wasm" -> "application/wasm"
        "txt" -> "text/plain"
        else -> "application/octet-stream"
    }
}

private fun refused(reason: String): WebResourceResponse =
    WebResourceResponse("text/plain", "utf-8", 403, reason, emptyMap(), ByteArrayInputStream("Forbidden".toByteArray()))

private fun notFound(): WebResourceResponse =
    WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream("Not found".toByteArray()))
