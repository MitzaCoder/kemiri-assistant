package dev.kemiri.assistant.data

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement

/**
 * A chat's subagents (`docs/SUBAGENTS.md`), as the panel shows them and the
 * offline copy keeps them (the web's `SubagentInfo`). A child streams on the
 * snapshot and the coalesced `subagents` event, which replaces rather than
 * merges, and comes from the parent's `kemiri-assistant-subagents` records offline.
 */

/** The custom message a finished child's result arrives as (`SUBAGENT_RESULTS` on the web). */
const val SUBAGENT_RESULTS = "subagent-results"

/** How a background child of a chat ended, when it is no longer running. */
enum class SubagentStatus(val wire: String) {
    Running("running"), Done("done"), Failed("failed"), Stopped("stopped"), Interrupted("interrupted");

    companion object {
        fun of(wire: String?) = entries.firstOrNull { it.wire == wire } ?: Stopped
    }
}

/**
 * One background child of a chat (the web's `SubagentInfo`): the task the
 * lead gave it, how it is going, and its own possibly-untrusted text. The
 * panel and the transcript are for the user only, never the model.
 */
@Immutable
data class SubagentInfo(
    val id: String,
    val title: String,
    /** The direction the lead gave it. */
    val task: String,
    /** `provider/model` it runs on. */
    val model: String,
    val thinking: ThinkingLevel,
    val status: SubagentStatus,
    val startedAt: Long,
    val endedAt: Long?,
    /** Time actually worked, excluding guard dialog waits. */
    val workingMs: Long,
    val turns: Int,
    /** The tool it is running now, if any. */
    val currentTool: String?,
    /** Recent activity lines, oldest first, bounded by the server. */
    val activity: List<String>,
    val result: String?,
    val error: String?,
)

/**
 * A subagent's own transcript, drawn read-only in the panel from
 * `GET /api/sessions/<id>/subagents/<childId>/transcript`. Online only, and
 * never shown to the model; the child's own session file is read as it is.
 */
@Immutable
data class SubagentTranscript(
    val id: String,
    val title: String,
    val model: ModelRef?,
    val thinkingLevel: ThinkingLevel,
    val messages: List<AgentMessage>,
)

// ---------------------------------------------------------------- parsing

fun parseSubagentInfo(element: JsonElement): SubagentInfo? {
    val o = element.objOrNull ?: return null
    val id = o.string("id") ?: return null
    return SubagentInfo(
        id = id,
        title = o.string("title") ?: "",
        task = o.string("task") ?: "",
        model = o.string("model") ?: "",
        thinking = ThinkingLevel.of(o.string("thinking")),
        status = SubagentStatus.of(o.string("status")),
        startedAt = o.long("startedAt") ?: 0,
        endedAt = o.long("endedAt"),
        workingMs = o.long("workingMs") ?: 0,
        turns = o.long("turns")?.toInt() ?: 0,
        currentTool = o.string("currentTool"),
        activity = stringList(o["activity"]),
        result = o.string("result"),
        error = o.string("error"),
    )
}

/** The children a snapshot or a `subagents` event carries. */
fun parseSubagents(element: JsonElement?): List<SubagentInfo> =
    (element as? JsonArray)?.mapNotNull(::parseSubagentInfo) ?: emptyList()

fun parseSubagentTranscript(element: JsonElement): SubagentTranscript? {
    val o = element.objOrNull ?: return null
    val id = o.string("id") ?: return null
    return SubagentTranscript(
        id = id,
        title = o.string("title") ?: "",
        model = parseModelRef(o["model"]),
        thinkingLevel = ThinkingLevel.of(o.string("thinkingLevel")),
        messages = o.array("messages")?.map(::parseMessage) ?: emptyList(),
    )
}

// ----------------------------------------------------------------- views

/** A child as the panel shows it: the child's own [SubagentInfo], plus the derived bits. */
@Immutable
data class SubagentView(val info: SubagentInfo, val waiting: Boolean) {
    /** `workingMs` formatted (`0.8s`, `1m 20s`). */
    val workingTime: String get() = duration(info.workingMs)
}

/** The children in the panel's order, marking the one each open question waits on. */
fun subagentViews(subagents: List<SubagentInfo>, waiting: Set<String> = emptySet()): List<SubagentView> =
    subagents.map { SubagentView(it, it.id in waiting) }

/** The child ids the chat's open guard questions name, for [subagentViews]. */
fun waitingSubagents(requests: List<UiRequest>): Set<String> =
    requests.mapNotNull { (it as? UiRequest.Confirm)?.subagentId }.toSet()
