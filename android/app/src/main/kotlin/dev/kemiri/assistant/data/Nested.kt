package dev.kemiri.assistant.data

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.mutableStateListOf
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * A codemode script's nested calls (`web/src/lib/chat/nested.ts`):
 * live from the `tool_execution_*` events while the script runs, or from the
 * outer result's `nestedCalls` once it is history. Only the call is kept,
 * never its result, so a row shows the tool, its arguments and how it went.
 */

/** One call a script made while it ran (the web's `NestedCall`). */
@Immutable
data class NestedCall(
    val id: String,
    val name: String,
    val args: JsonElement?,
    val parentToolCallId: String,
    val status: String,
    val error: String? = null,
    val durationMs: Long? = null,
)

/** One call in a finished script's record (the web's `NestedToolCall`). */
@Immutable
data class NestedToolCall(
    val id: String,
    val name: String,
    /** Omitted when over pi's size limits; [argumentsBytes] then gives their size. */
    val arguments: JsonObject?,
    val argumentsBytes: Long?,
    val status: String,
    val durationMs: Long?,
    val error: String?,
)

/** The bounded record on a finished tool result (the web's `NestedToolCalls`). */
@Immutable
data class NestedToolCalls(val calls: List<NestedToolCall>, val complete: Boolean)

/** How a nested call shows: running, done, failed, waiting for the user, or unfinished. */
enum class NestedStatus { Running, Done, Error, Waiting, Unfinished }

/** A nested call as the chat shows it (the web's `NestedCallView`). */
@Immutable
data class NestedCallView(
    val id: String,
    val name: String,
    /** null when the arguments were dropped; [argumentsBytes] then gives their size. */
    val summary: String?,
    val argumentsBytes: Long?,
    val status: NestedStatus,
    val error: String?,
    val durationMs: Long?,
    /** 0 for a call the outer tool made, 1 for a call that call made, … */
    val depth: Int,
)

// ---------------------------------------------------------------- parsing

fun parseNestedToolCall(element: JsonElement): NestedToolCall? {
    val o = element.objOrNull ?: return null
    val id = o.string("id") ?: return null
    return NestedToolCall(
        id = id,
        name = o.string("name") ?: "",
        arguments = o.obj("arguments"),
        argumentsBytes = o.long("argumentsBytes"),
        status = o.string("status") ?: "unfinished",
        durationMs = o.long("durationMs"),
        error = o.string("error"),
    )
}

fun parseNestedToolCalls(element: JsonElement?): NestedToolCalls? {
    val o = element?.objOrNull ?: return null
    return NestedToolCalls(
        calls = o.array("calls")?.mapNotNull(::parseNestedToolCall) ?: emptyList(),
        complete = o.bool("complete") ?: false,
    )
}

/** A live nested call from the reconnect snapshot. */
fun parseNestedCall(element: JsonElement): NestedCall? {
    val o = element.objOrNull ?: return null
    val id = o.string("id") ?: return null
    val parent = o.string("parentToolCallId") ?: return null
    return NestedCall(
        id = id,
        name = o.string("name") ?: "",
        args = o["args"],
        parentToolCallId = parent,
        status = o.string("status") ?: "running",
        error = o.string("error"),
        durationMs = o.long("durationMs"),
    )
}

// ----------------------------------------------------------------- views

/** How deep under [rootId] a nested id sits, from the ids alone (`C/1/2` is 1 under `C`). */
fun depthUnder(rootId: String, id: String): Int =
    id.removePrefix(rootId).split('/').count { it.isNotEmpty() } - 1

/** Whether [id] is a call the model-issued call [rootId] made (a script's own call). */
fun belongsUnder(rootId: String, id: String): Boolean = id.startsWith("$rootId/")

/** The script's calls while it runs, in the order they started. */
fun liveNestedCalls(
    calls: Iterable<NestedCall>,
    rootId: String,
    cwd: String?,
    waiting: Set<String> = emptySet(),
): List<NestedCallView> = calls
    .filter { belongsUnder(rootId, it.id) }
    .map { call ->
        NestedCallView(
            id = call.id,
            name = call.name,
            summary = toolSummary(call.name, (call.args as? JsonObject) ?: JsonObject(emptyMap()), cwd),
            argumentsBytes = null,
            status = when {
                call.id in waiting -> NestedStatus.Waiting
                call.status == "running" -> NestedStatus.Running
                call.status == "error" -> NestedStatus.Error
                else -> NestedStatus.Done
            },
            error = call.error,
            durationMs = call.durationMs,
            depth = depthUnder(rootId, call.id),
        )
    }

/** The script's calls from the result of a finished one. */
fun historyNestedCalls(nested: NestedToolCalls?, rootId: String, cwd: String?): List<NestedCallView> =
    (nested?.calls ?: emptyList())
        .filter { belongsUnder(rootId, it.id) }
        .map { call ->
            NestedCallView(
                id = call.id,
                name = call.name,
                summary = call.arguments?.let { toolSummary(call.name, it, cwd) },
                argumentsBytes = call.argumentsBytes,
                status = when (call.status) {
                    "ok" -> NestedStatus.Done
                    "error" -> NestedStatus.Error
                    else -> NestedStatus.Unfinished
                },
                error = call.error,
                durationMs = call.durationMs,
                depth = depthUnder(rootId, call.id),
            )
        }

/**
 * The nested calls of a running codemode script, by id (the web's live
 * `nestedCalls` map): fed by `tool_execution_*`, restored from a reconnect
 * snapshot, and dropped when the model-issued call or the run ends.
 */
@Stable
class NestedCallsState(private val clock: () -> Long = System::currentTimeMillis) {
    private val order = mutableStateListOf<NestedCall>()
    private val started = mutableMapOf<String, Long>()

    /** The calls, in the order they started. */
    val calls: List<NestedCall> get() = order

    fun start(id: String, name: String, args: JsonElement?, parentToolCallId: String) {
        order.removeAll { it.id == id }
        order.add(NestedCall(id, name, args, parentToolCallId, "running"))
        started[id] = clock()
    }

    fun end(id: String, isError: Boolean, error: String?) {
        val index = order.indexOfFirst { it.id == id }
        if (index < 0) return
        order[index] = order[index].copy(
            status = if (isError) "error" else "done",
            error = error,
            durationMs = clock() - (started[id] ?: clock()),
        )
        started.remove(id)
    }

    /** The calls of a reconnect snapshot, replacing whatever was kept. */
    fun restore(calls: List<NestedCall>) {
        clear()
        order.addAll(calls)
    }

    /** Drops a finished model-issued call's nested calls: the result message carries them now. */
    fun prune(rootId: String) {
        val gone = order.filter { rootOf(it.id) == rootId }.map { it.id }.toSet()
        if (gone.isEmpty()) return
        order.removeAll { it.id in gone }
        for (id in gone) started.remove(id)
    }

    fun clear() {
        order.clear()
        started.clear()
    }

    private fun rootOf(id: String): String {
        var current = id
        while (true) {
            current = order.firstOrNull { it.id == current }?.parentToolCallId ?: return current
        }
    }
}
