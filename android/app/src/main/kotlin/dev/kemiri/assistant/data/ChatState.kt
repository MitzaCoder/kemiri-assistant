package dev.kemiri.assistant.data

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import okhttp3.Response
import okhttp3.sse.EventSource
import okhttp3.sse.EventSourceListener

data class PendingPrompt(val text: String, val images: List<ImageContent>)

data class Toast(val id: Long, val message: String, val level: String)

data class Queue(val steering: List<String> = emptyList(), val followUp: List<String> = emptyList())

/**
 * The app's mirror of one pi session, fed by the server's event stream: a
 * snapshot, then deltas (`web/src/lib/chat/chat-state.svelte.ts`).
 * Until the stream's snapshot comes, and while the server is out of reach,
 * it shows the phone's [copy] of the chat, if there is one ([connected]
 * stays false).
 *
 * Events arrive on OkHttp's thread and are applied in order on the main
 * thread; Compose folds the state changes of one frame into one
 * recomposition, so a fast token stream redraws once per frame.
 */
@Stable
class ChatState(
    val id: String,
    private val api: AssistantApi,
    private val scope: CoroutineScope,
    private val copy: (suspend () -> JsonObject?)? = null,
) {
    var messages by mutableStateOf<List<AgentMessage>>(emptyList())
        private set
    var streamingMessage by mutableStateOf<AssistantMessage?>(null)
        private set
    val runningTools = mutableStateMapOf<String, RunningTool>()
    /** A codemode script's nested calls while it runs (the web's live `nestedCalls`). */
    val nestedCalls = NestedCallsState()
    var isStreaming by mutableStateOf(false)
        private set
    var model by mutableStateOf<ModelRef?>(null)
        private set
    var thinkingLevel by mutableStateOf(ThinkingLevel.Medium)
        private set
    var thinkingLevels by mutableStateOf<List<ThinkingLevel>>(emptyList())
        private set
    var name by mutableStateOf<String?>(null)
        private set
    var cwd by mutableStateOf<String?>(null)
        private set
    var queue by mutableStateOf(Queue())
        private set
    val statuses = mutableStateMapOf<String, String>()
    val widgets = mutableStateMapOf<String, List<String>>()
    /** Background children of this chat, running or finished; the panel draws them (the web's `subagents`). */
    val subagents = mutableStateListOf<SubagentInfo>()
    var uiRequests by mutableStateOf<List<UiRequest>>(emptyList())
    var contextUsage by mutableStateOf<ContextUsage?>(null)
        private set
    var retry by mutableStateOf<Retry?>(null)
        private set
    var compacting by mutableStateOf(false)
        private set
    var connected by mutableStateOf(false)
        private set
    var loaded by mutableStateOf(false)
        private set
    var pendingPrompt by mutableStateOf<PendingPrompt?>(null)
    val toasts = mutableStateListOf<Toast>()

    /** Called when a turn ends or a run settles (e.g. to refresh the chat list). */
    var onSettled: (() -> Unit)? = null
    /** Called when the chat is deleted, here or elsewhere. */
    var onDeleted: (() -> Unit)? = null

    private var source: EventSource? = null
    private var consumer: Job? = null
    private var retryJob: Job? = null
    private var disposed = false
    private var failures = 0

    fun connect() {
        disposed = false
        if (source != null) return
        // Started offline: the server does not have it yet, so there is nothing to listen to.
        if (dev.kemiri.assistant.offline.isLocal(id)) {
            loaded = true
            return
        }
        if (!loaded && copy != null) scope.launch(Dispatchers.Main.immediate) {
            val kept = runCatching { copy.invoke() }.getOrNull()
            if (kept != null && !loaded) applySnapshot(kept, live = false)
        }
        val events = Channel<Pair<String?, String>>(Channel.UNLIMITED)
        consumer = scope.launch(Dispatchers.Main.immediate) {
            for ((type, data) in events) {
                runCatching {
                    val json = WireJson.parseToJsonElement(data).jsonObject
                    if (type == "snapshot") applySnapshot(json) else apply(json)
                }.onFailure { android.util.Log.w("ChatState", "Bad event: ${data.take(200)}", it) }
            }
        }
        source = api.events(id, object : EventSourceListener() {
            override fun onOpen(eventSource: EventSource, response: Response) {
                failures = 0
            }

            override fun onEvent(eventSource: EventSource, id: String?, type: String?, data: String) {
                events.trySend(type to data)
            }

            override fun onFailure(eventSource: EventSource, t: Throwable?, response: Response?) {
                events.close()
                scope.launch(Dispatchers.Main.immediate) { lost(eventSource, response?.code) }
            }

            override fun onClosed(eventSource: EventSource) {
                events.close()
                scope.launch(Dispatchers.Main.immediate) { lost(eventSource, null) }
            }
        })
    }

    /** The stream ended: try again, sooner after a blip, up to every 10 s. */
    private fun lost(eventSource: EventSource, @Suppress("UNUSED_PARAMETER") status: Int?) {
        if (source !== eventSource) return
        source = null
        connected = false
        if (disposed) return
        // Like the browser's EventSource: keep trying, even after a 404 (the server may be restarting).
        val wait = minOf(2_000L * (1 shl minOf(failures, 3)), 10_000L)
        failures++
        retryJob = scope.launch {
            delay(wait)
            if (!disposed) connect()
        }
    }

    /** Stops listening, e.g. while the app is in the background; [connect] resumes from a snapshot. */
    fun disconnect() {
        disposed = true
        retryJob?.cancel()
        source?.cancel()
        source = null
        consumer?.cancel()
        connected = false
    }

    /** A model or effort picked offline, shown until the server says otherwise. */
    fun assume(model: ModelRef? = null, level: ThinkingLevel? = null, levels: List<ThinkingLevel>? = null) {
        if (model != null) this.model = model
        if (level != null) thinkingLevel = level
        if (levels != null) thinkingLevels = levels
    }

    /** Questions the server closed, so a failed answer does not bring one back. */
    private val closedUi = mutableSetOf<String>()

    /**
     * Answers an extension's question: hides it at once, shows it again if
     * the answer did not get through, and says [closed] if it had already
     * closed. [send] delivers the answer and tells whether it was still open.
     */
    fun answer(request: UiRequest, closed: String, send: suspend () -> Boolean) {
        uiRequests = uiRequests.filter { it.id != request.id }
        scope.launch {
            runCatching { send() }
                .onSuccess { open -> if (!open) toast(closed) }
                .onFailure { err ->
                    val shown = uiRequests.any { it.id == request.id }
                    if (!shown && request.id !in closedUi) uiRequests = listOf(request) + uiRequests
                    toast(err.message ?: "$err", "error")
                }
        }
    }

    private var toastId = 0L

    fun toast(message: String, level: String = "info") {
        val toast = Toast(++toastId, message, level)
        toasts.add(toast)
        scope.launch {
            delay(if (level == "error") 8000 else 4500)
            dismissToast(toast.id)
        }
    }

    fun dismissToast(id: Long) {
        toasts.removeAll { it.id == id }
    }

    /** Takes a snapshot: the stream's, or with [live] false the phone's copy, which leaves the chat unconnected. */
    private fun applySnapshot(s: JsonObject, live: Boolean = true) {
        messages = s.array("messages")?.map(::parseMessage) ?: emptyList()
        streamingMessage = s["streamingMessage"]?.takeIf { it is JsonObject }?.let(::parseMessage) as? AssistantMessage
        runningTools.clear()
        s.array("runningTools")?.mapNotNull(::parseRunningTool)?.forEach { runningTools[it.toolCallId] = it }
        nestedCalls.restore(s.array("nestedCalls")?.mapNotNull(::parseNestedCall) ?: emptyList())
        isStreaming = s.bool("isStreaming") ?: false
        model = parseModelRef(s["model"])
        thinkingLevel = ThinkingLevel.of(s.string("thinkingLevel"))
        thinkingLevels = stringList(s["thinkingLevels"]).map(ThinkingLevel::of)
        name = s.string("name")
        cwd = s.string("cwd")
        NoteLinks.roots = stringList(s["notes"])
        s.obj("queue").let { queue = Queue(stringList(it?.get("steering")), stringList(it?.get("followUp"))) }
        statuses.clear()
        statuses.putAll(stringMap(s["statuses"]))
        widgets.clear()
        widgets.putAll(linesMap(s["widgets"]))
        subagents.clear()
        subagents.addAll(parseSubagents(s["subagents"]))
        uiRequests = s.array("uiRequests")?.mapNotNull(::parseUiRequest) ?: emptyList()
        contextUsage = parseContextUsage(s["contextUsage"])
        retry = s.obj("retry")?.let { Retry(it.long("attempt")?.toInt() ?: 0, it.long("maxAttempts")?.toInt() ?: 0, it.string("errorMessage") ?: "") }
        compacting = s.bool("compacting") ?: false
        pendingPrompt?.let {
            val last = messages.lastOrNull { m -> m is UserMessage }
            if (last != null && last.timestamp >= System.currentTimeMillis() - 60_000) pendingPrompt = null
        }
        loaded = true
        connected = live
    }

    /** Replaces the streaming message's block [index], creating it with [create] if it is not a [T]. */
    private inline fun <reified T : Content> block(index: Int, create: () -> T, update: (T) -> T) {
        val message = streamingMessage ?: return
        val content = message.content.toMutableList()
        while (content.size <= index) content.add(UnknownContent(JsonObject(emptyMap())))
        val current = content[index] as? T ?: create()
        content[index] = update(current)
        streamingMessage = message.copy(content = content)
    }

    private fun apply(e: JsonObject) {
        when (e.string("type")) {
            "agent_start" -> isStreaming = true
            "agent_settled" -> {
                isStreaming = false
                streamingMessage = null
                runningTools.clear()
                nestedCalls.clear()
                retry = null
                onSettled?.invoke()
            }
            "message_start" -> {
                val message = parseMessage(e["message"]!!)
                if (message is AssistantMessage) streamingMessage = message
                else {
                    if (message is UserMessage) pendingPrompt = null
                    messages = messages + message
                }
            }
            "message_end" -> {
                val message = parseMessage(e["message"]!!)
                if (message is AssistantMessage) {
                    streamingMessage = null
                    messages = messages + message
                } else {
                    // Added on message_start; replace it with the final copy.
                    val i = messages.indexOfLast { it.role == message.role && it.timestamp == message.timestamp }
                    messages = if (i >= 0) messages.toMutableList().also { it[i] = message } else messages + message
                }
            }
            "text_start" -> block(index(e), { TextContent("") }) { it }
            "text_delta" -> block(index(e), { TextContent("") }) { it.copy(text = it.text + (e.string("delta") ?: "")) }
            "text_end" -> block(index(e), { TextContent("") }) { it.copy(text = e.string("content") ?: it.text) }
            "thinking_start" -> block(index(e), { ThinkingContent("") }) { it }
            "thinking_delta" -> block(index(e), { ThinkingContent("") }) { it.copy(thinking = it.thinking + (e.string("delta") ?: "")) }
            "thinking_end" -> block(index(e), { ThinkingContent("") }) { it.copy(thinking = e.string("content") ?: it.thinking) }
            "toolcall_start" -> block(index(e), {
                ToolCall(e.string("id") ?: "", e.string("toolName") ?: "", JsonObject(emptyMap()))
            }) { it }
            "toolcall_delta" -> block(index(e), { ToolCall("", "", JsonObject(emptyMap())) }) {
                it.copy(arguments = e.obj("arguments") ?: it.arguments)
            }
            "toolcall_end" -> e["toolCall"]?.let(::parseContent)?.let { call ->
                block(index(e), { call as? ToolCall ?: ToolCall("", "", JsonObject(emptyMap())) }) { call as? ToolCall ?: it }
            }
            "turn_end" -> onSettled?.invoke() // pi writes the session file lazily; the first turn lists the chat.
            "usage" -> streamingMessage?.let { streamingMessage = it.copy(usage = parseUsage(e["usage"])) }
            "tool_execution_start" -> {
                val id = e.string("toolCallId") ?: return
                val parent = e.string("parentToolCallId")
                if (parent != null) nestedCalls.start(id, e.string("toolName") ?: "", e["args"], parent)
                else runningTools[id] = RunningTool(id, e.string("toolName") ?: "", e["args"], null)
            }
            "tool_execution_update" -> {
                val id = e.string("toolCallId") ?: return
                val tool = runningTools[id] ?: return // Nested calls keep only what history would.
                runningTools[id] = tool.copy(partial = parseContentList(e.obj("partialResult")?.get("content")))
            }
            "tool_execution_end" -> e.string("toolCallId")?.let { id ->
                if (nestedCalls.calls.any { it.id == id }) {
                    val isError = e.bool("isError") ?: false
                    nestedCalls.end(id, isError, if (isError) nestedError(e) else null)
                } else {
                    runningTools.remove(id)
                    nestedCalls.prune(id)
                }
            }
            "queue_update" -> queue = Queue(stringList(e["steering"]), stringList(e["followUp"]))
            "session_info_changed" -> name = e.string("name")
            "session_deleted" -> onDeleted?.invoke()
            "model_changed" -> {
                model = parseModelRef(e["model"])
                thinkingLevels = stringList(e["thinkingLevels"]).map(ThinkingLevel::of)
            }
            "thinking_level_changed" -> thinkingLevel = ThinkingLevel.of(e.string("level"))
            "context_usage" -> contextUsage = parseContextUsage(e["contextUsage"])
            "compaction_start" -> compacting = true
            "compaction_end" -> {
                compacting = false
                e.string("errorMessage")?.let { toast(it, "error") }
            }
            "auto_retry_start" -> retry = Retry(
                e.long("attempt")?.toInt() ?: 0,
                e.long("maxAttempts")?.toInt() ?: 0,
                e.string("errorMessage") ?: "",
            )
            "auto_retry_end" -> {
                retry = null
                if (e.bool("success") == false) e.string("finalError")?.let { toast(it, "error") }
            }
            "ui_request" -> e["request"]?.let(::parseUiRequest)?.let { uiRequests = uiRequests + it }
            "ui_resolved" -> e.string("id")?.let { id ->
                closedUi += id
                uiRequests = uiRequests.filter { it.id != id }
            }
            "notify" -> toast(e.string("message") ?: "", e.string("level") ?: "info")
            "status" -> {
                val key = e.string("key") ?: return
                val text = e.string("text")
                if (text == null) statuses.remove(key) else statuses[key] = text
            }
            "widget" -> {
                val key = e.string("key") ?: return
                val lines = e["lines"]
                if (lines == null || lines !is kotlinx.serialization.json.JsonArray) widgets.remove(key) else widgets[key] = stringList(lines)
            }
            // The extension's children, a coalesced event that replaces rather than merges.
            "subagents" -> {
                subagents.clear()
                subagents.addAll(parseSubagents(e["subagents"]))
            }
            "error" -> {
                pendingPrompt = null
                toast(e.string("message") ?: "", "error")
            }
        }
    }

    private fun index(e: JsonObject) = e.long("contentIndex")?.toInt() ?: 0

    /**
     * A child's own transcript, read-only in the panel
     * (`GET /api/sessions/<id>/subagents/<childId>/transcript`). Online only.
     */
    suspend fun subagentTranscript(childId: String): SubagentTranscript =
        parseSubagentTranscript(WireJson.parseToJsonElement(api.subagentTranscript(id, childId)))
            ?: throw IllegalStateException("Bad subagent transcript")

    /** What a failed nested call says, for its row (the web's `errorText`). */
    private fun nestedError(e: JsonObject): String? =
        e.obj("result")?.let { parseContentList(it["content"]).text() }?.take(500)?.ifEmpty { null }
}
