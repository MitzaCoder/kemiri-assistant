package dev.kemiri.assistant.data

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull

/**
 * The server's wire types (`web/src/lib/pi/types.ts`), which
 * mirror pi's messages. Messages are parsed by hand from JSON so unknown
 * roles, blocks and fields pass through instead of failing the chat.
 */

val WireJson = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    coerceInputValues = true
}

enum class ThinkingLevel(val wire: String) {
    Off("off"), Minimal("minimal"), Low("low"), Medium("medium"), High("high"), XHigh("xhigh"), Max("max");

    companion object {
        fun of(wire: String?) = entries.firstOrNull { it.wire == wire } ?: Medium
    }
}

// ---------------------------------------------------------------- content

@Immutable
sealed interface Content

@Immutable
data class TextContent(val text: String) : Content

/** An image; in a chat's offline copy, [data] is empty and [media] names it in the media store (`/api/media/<id>`). */
@Immutable
data class ImageContent(val data: String, val mimeType: String, val media: String? = null) : Content

@Immutable
data class ThinkingContent(val thinking: String, val redacted: Boolean = false) : Content

@Immutable
data class ToolCall(val id: String, val name: String, val arguments: JsonObject) : Content

@Immutable
data class UnknownContent(val raw: JsonObject) : Content

@Immutable
data class Usage(
    val input: Long = 0,
    val output: Long = 0,
    val cacheRead: Long = 0,
    val cacheWrite: Long = 0,
    val costTotal: Double = 0.0,
)

// --------------------------------------------------------------- messages

@Immutable
sealed interface AgentMessage {
    val role: String
    val timestamp: Long
}

@Immutable
data class UserMessage(val content: List<Content>, override val timestamp: Long) : AgentMessage {
    override val role get() = "user"
}

@Immutable
data class AssistantMessage(
    val content: List<Content>,
    val provider: String,
    val model: String,
    val usage: Usage,
    val stopReason: String,
    val errorMessage: String?,
    override val timestamp: Long,
    /** When the message finished; added by the web server. */
    val endedAt: Long?,
) : AgentMessage {
    override val role get() = "assistant"
}

@Immutable
data class ToolResultMessage(
    val toolCallId: String,
    val toolName: String,
    val content: List<Content>,
    val details: JsonElement?,
    val isError: Boolean,
    override val timestamp: Long,
    /**
     * A codemode script's calls, on the outer result, never their results
     * (`NestedToolCalls` in the web's `pi/types.ts`); null for any other tool.
     */
    val nestedCalls: NestedToolCalls? = null,
) : AgentMessage {
    override val role get() = "toolResult"
}

@Immutable
data class BashExecutionMessage(
    val command: String,
    val output: String,
    val exitCode: Int?,
    val cancelled: Boolean,
    val excludeFromContext: Boolean,
    override val timestamp: Long,
) : AgentMessage {
    override val role get() = "bashExecution"
}

@Immutable
data class CustomMessage(
    val customType: String,
    val content: List<Content>,
    val display: Boolean,
    override val timestamp: Long,
) : AgentMessage {
    override val role get() = "custom"
}

@Immutable
data class SummaryMessage(
    override val role: String,
    val summary: String,
    val tokensBefore: Long?,
    override val timestamp: Long,
) : AgentMessage

@Immutable
data class SystemMessage(
    val toolsAdded: List<String>,
    val toolsRemoved: List<String>,
    override val timestamp: Long,
) : AgentMessage {
    override val role get() = "system"
}

@Immutable
data class UnknownMessage(override val role: String, override val timestamp: Long, val raw: JsonObject) : AgentMessage

// --------------------------------------------------------- the rest of it

@Serializable
data class ModelRef(val provider: String, val id: String)

@Immutable
@Serializable
data class ModelInfo(
    val provider: String,
    val id: String,
    val name: String,
    val reasoning: Boolean = false,
    val input: List<String> = listOf("text"),
    val contextWindow: Long = 0,
    val thinkingLevels: List<String> = listOf("off"),
    val favorite: Boolean = false,
) {
    val ref get() = ModelRef(provider, id)
    val levels get() = thinkingLevels.map(ThinkingLevel::of)
}

@Immutable
@Serializable
data class ModelCatalog(
    val models: List<ModelInfo>,
    val defaultModel: ModelRef,
    val defaultThinkingLevel: String = "medium",
    val uses: Map<String, ModelUseInfo> = emptyMap(),
    /** The server's time zone (`KEMIRI_ASSISTANT_TIME_ZONE`), for [Schedule]; empty from a server that predates it. */
    val timeZone: String = "",
    val assistantName: String = DEFAULT_ASSISTANT_NAME,
)

/**
 * The parts of the app besides chats that run a model, each with its own
 * choice in Settings → Models (the web's `#lib/pi/uses`), by their wire names.
 */
enum class ModelUse(val wire: String) {
    Tasks("tasks"), Checkins("checkins"), Triage("triage"), Drafts("drafts"), Guard("guard"), Speech("speech"), Subagents("subagents");

    /**
     * Without an effort picked, triage and drafts run at a low one rather than the chats',
     * command checks and replies read aloud at none, and subagents at medium.
     */
    val defaultEffort get() = when (this) {
        Triage, Drafts -> ThinkingLevel.Low
        Guard, Speech -> ThinkingLevel.Off
        Subagents -> ThinkingLevel.Medium
        else -> null
    }

    /** The parts that switch thinking off themselves (`enable_thinking: false`), so `off` is open to them on any model. */
    val switchesThinkingOff get() = this == Guard || this == Speech
}

/** What a part runs with: its model, or the chats' when none is picked, and the effort fitted to it. */
@Immutable
@Serializable
data class ModelRuns(val model: ModelRef, val thinkingLevel: String)

/** A part's choice (`null` follows the chats'), what it runs with, and whether the picked model is gone. */
@Immutable
@Serializable
data class ModelUseInfo(
    val model: ModelRef? = null,
    val thinkingLevel: String? = null,
    val runs: ModelRuns,
    val unavailable: Boolean = false,
)

/** What the settings page changes on the server (`Settings` in the web's `pi/types.ts`). */
@Immutable
@Serializable
data class ServerSettings(
    val defaultModel: ModelRef,
    val defaultThinkingLevel: String = "medium",
    val uses: Map<String, ModelUseInfo> = emptyMap(),
    val assistantName: String = DEFAULT_ASSISTANT_NAME,
) {
    fun use(use: ModelUse) = uses[use.wire]
}

@Immutable
@Serializable
data class SessionSummary(
    val id: String,
    val title: String,
    val created: Long = 0,
    val modified: Long,
    val messageCount: Int = 0,
    val streaming: Boolean = false,
    /** For filtering the list ([Tags]), sorted. */
    val tags: List<String> = emptyList(),
    /** Changes whenever the chat's session file does: a copy kept offline older than it is fetched again. */
    val revision: String = "",
)

@Immutable
sealed interface UiRequest {
    val id: String
    val title: String

    data class Select(override val id: String, override val title: String, val options: List<String>) : UiRequest
    /** [check] is set when the guard asks about a call; [message] says it all as text. */
    /**
     * [check] is the guard asking about a call; [toolCallId] names a nested call it is
     * about, to mark it; [subagentId] names the child whose guard asks, so the panel marks it.
     */
    data class Confirm(
        override val id: String,
        override val title: String,
        val message: String,
        val check: GuardCheck? = null,
        val toolCallId: String? = null,
        val subagentId: String? = null,
    ) : UiRequest
    data class Input(override val id: String, override val title: String, val placeholder: String?) : UiRequest
    data class Editor(override val id: String, override val title: String, val prefill: String?) : UiRequest
}

/**
 * A call the guard asks about (the web's `GuardCheck`): exactly what would
 * run, the command checker's plain words for it, why it asks, where the
 * chat's untrusted content came from, what "Allow for this chat" covers,
 * and when it is skipped in a run nobody watches.
 */
@Immutable
data class GuardCheck(
    val tool: String,
    val action: String,
    val explanation: String?,
    val reasons: List<GuardReason>,
    val sources: List<String>,
    val scope: List<String>?,
    val skipsAt: Long?,
)

/** A rule (`sends-data`, `deletes`, …), the checker (`checker`, its words in [text]), or `unchecked`. */
@Immutable
data class GuardReason(val code: String, val text: String?)

@Immutable
data class RunningTool(val toolCallId: String, val toolName: String, val args: JsonElement?, val partial: List<Content>?)

@Immutable
@Serializable
data class ContextUsage(val tokens: Long? = null, val contextWindow: Long = 0, val percent: Double? = null)

@Immutable
data class Retry(val attempt: Int, val maxAttempts: Int, val errorMessage: String)

// ---------------------------------------------------------------- parsing

private val JsonElement?.obj get() = this as? JsonObject
private val JsonElement?.str get() = (this as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
private val JsonElement?.long get() = (this as? JsonPrimitive)?.longOrNull ?: (this as? JsonPrimitive)?.doubleOrNull?.toLong()
private val JsonElement?.double get() = (this as? JsonPrimitive)?.doubleOrNull
private val JsonElement?.bool get() = (this as? JsonPrimitive)?.booleanOrNull

fun JsonObject.string(key: String) = this[key].str
fun JsonObject.long(key: String) = this[key].long
fun JsonObject.double(key: String) = this[key].double
fun JsonObject.bool(key: String) = this[key].bool
fun JsonObject.obj(key: String) = this[key].obj
fun JsonObject.array(key: String) = this[key] as? JsonArray

fun parseContent(element: JsonElement): Content {
    val o = element.obj ?: return UnknownContent(JsonObject(emptyMap()))
    return when (o.string("type")) {
        "text" -> TextContent(o.string("text") ?: "")
        "image" -> ImageContent(o.string("data") ?: "", o.string("mimeType") ?: "image/png", o.string("media"))
        "thinking" -> ThinkingContent(o.string("thinking") ?: "", o.bool("redacted") ?: false)
        "toolCall" -> ToolCall(o.string("id") ?: "", o.string("name") ?: "", o.obj("arguments") ?: JsonObject(emptyMap()))
        else -> UnknownContent(o)
    }
}

/** `string | (TextContent | ImageContent)[]`. */
fun parseContentList(element: JsonElement?): List<Content> = when (element) {
    null, JsonNull -> emptyList()
    is JsonPrimitive -> listOf(TextContent(element.contentOrNull ?: ""))
    is JsonArray -> element.map(::parseContent)
    else -> emptyList()
}

fun parseUsage(element: JsonElement?): Usage {
    val o = element.obj ?: return Usage()
    return Usage(
        input = o.long("input") ?: 0,
        output = o.long("output") ?: 0,
        cacheRead = o.long("cacheRead") ?: 0,
        cacheWrite = o.long("cacheWrite") ?: 0,
        costTotal = o.obj("cost")?.double("total") ?: 0.0,
    )
}

private fun names(element: JsonElement?): List<String> =
    (element as? JsonArray)?.map { it.str ?: it.obj?.string("name") ?: "?" } ?: emptyList()

fun parseMessage(element: JsonElement): AgentMessage {
    val o = element.jsonObject
    val role = o.string("role") ?: "?"
    val ts = o.long("timestamp") ?: 0
    return when (role) {
        "user" -> UserMessage(parseContentList(o["content"]), ts)
        "assistant" -> AssistantMessage(
            content = parseContentList(o["content"]),
            provider = o.string("provider") ?: "",
            model = o.string("model") ?: "",
            usage = parseUsage(o["usage"]),
            stopReason = o.string("stopReason") ?: "stop",
            errorMessage = o.string("errorMessage"),
            timestamp = ts,
            endedAt = o.long("endedAt"),
        )
        "toolResult" -> ToolResultMessage(
            toolCallId = o.string("toolCallId") ?: "",
            toolName = o.string("toolName") ?: "",
            content = parseContentList(o["content"]),
            details = o["details"],
            isError = o.bool("isError") ?: false,
            timestamp = ts,
            nestedCalls = parseNestedToolCalls(o["nestedCalls"]),
        )
        "bashExecution" -> BashExecutionMessage(
            command = o.string("command") ?: "",
            output = o.string("output") ?: "",
            exitCode = o.long("exitCode")?.toInt(),
            cancelled = o.bool("cancelled") ?: false,
            excludeFromContext = o.bool("excludeFromContext") ?: false,
            timestamp = ts,
        )
        "custom" -> CustomMessage(
            customType = o.string("customType") ?: "",
            content = parseContentList(o["content"]),
            display = o.bool("display") ?: false,
            timestamp = ts,
        )
        "branchSummary", "compactionSummary" -> SummaryMessage(role, o.string("summary") ?: "", o.long("tokensBefore"), ts)
        "system" -> SystemMessage(names(o["toolsAdded"]), names(o["toolsRemoved"]), ts)
        else -> UnknownMessage(role, ts, o)
    }
}

fun parseUiRequest(element: JsonElement): UiRequest? {
    val o = element.obj ?: return null
    val id = o.string("id") ?: return null
    val title = o.string("title") ?: ""
    return when (o.string("method")) {
        "select" -> UiRequest.Select(id, title, o.array("options")?.mapNotNull { it.str } ?: emptyList())
        "confirm" -> UiRequest.Confirm(id, title, o.string("message") ?: "", o["check"]?.let(::parseGuardCheck), o.string("toolCallId"), o.string("subagentId"))
        "input" -> UiRequest.Input(id, title, o.string("placeholder"))
        "editor" -> UiRequest.Editor(id, title, o.string("prefill"))
        else -> null
    }
}

fun parseGuardCheck(element: JsonElement): GuardCheck? {
    val o = element.obj ?: return null
    return GuardCheck(
        tool = o.string("tool") ?: return null,
        action = o.string("action") ?: return null,
        explanation = o.string("explanation"),
        reasons = o.array("reasons")?.mapNotNull { r -> r.obj?.let { GuardReason(it.string("code") ?: return@let null, it.string("text")) } } ?: emptyList(),
        sources = o.array("sources")?.mapNotNull { it.str } ?: emptyList(),
        scope = o.array("scope")?.mapNotNull { it.str }?.takeIf { it.isNotEmpty() },
        skipsAt = o.long("skipsAt"),
    )
}

/** The command checker's note on a tool result (`details.guard`): what the call does, and whether the user was asked. */
fun guardNoteOf(details: JsonElement?): Pair<String, Boolean>? {
    val guard = details.obj?.get("guard").obj ?: return null
    val explanation = guard.string("explanation")?.takeIf { it.isNotBlank() } ?: return null
    return explanation to ((guard["asked"] as? JsonPrimitive)?.booleanOrNull ?: false)
}

fun parseModelRef(element: JsonElement?): ModelRef? {
    val o = element.obj ?: return null
    return ModelRef(o.string("provider") ?: return null, o.string("id") ?: return null)
}

fun parseRunningTool(element: JsonElement): RunningTool? {
    val o = element.obj ?: return null
    return RunningTool(
        toolCallId = o.string("toolCallId") ?: return null,
        toolName = o.string("toolName") ?: "",
        args = o["args"],
        partial = o.obj("partialResult")?.let { parseContentList(it["content"]) },
    )
}

fun parseContextUsage(element: JsonElement?): ContextUsage? =
    element.obj?.let { runCatching { WireJson.decodeFromJsonElement(ContextUsage.serializer(), it) }.getOrNull() }

fun stringList(element: JsonElement?): List<String> = (element as? JsonArray)?.mapNotNull { it.str } ?: emptyList()

fun stringMap(element: JsonElement?): Map<String, String> =
    element.obj?.mapNotNull { (k, v) -> v.str?.let { k to it } }?.toMap() ?: emptyMap()

fun linesMap(element: JsonElement?): Map<String, List<String>> =
    element.obj?.mapValues { (_, v) -> stringList(v) } ?: emptyMap()

// ------------------------------------------------------------- utilities

fun List<Content>.text(): String = filterIsInstance<TextContent>().joinToString("\n") { it.text }

fun List<Content>.images(): List<ImageContent> = filterIsInstance<ImageContent>()

fun JsonElement?.jsonString(): String? = str

val JsonElement.objOrNull get() = this as? JsonObject
val JsonElement.arrayOrNull get() = runCatching { jsonArray }.getOrNull()

const val DEFAULT_ASSISTANT_NAME = "Kemiri"
