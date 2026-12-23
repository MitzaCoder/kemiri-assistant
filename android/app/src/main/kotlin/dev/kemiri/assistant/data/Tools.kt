package dev.kemiri.assistant.data

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull

/** Tool call helpers (`web/src/lib/chat/tools.ts`). */

/** Tools whose `prompt` argument is a task prompt, shown rendered rather than as JSON. */
val TASK_EDIT_TOOLS = setOf("schedule_task", "update_task")

private fun JsonObject.str(key: String) = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
private fun JsonObject.num(key: String) = (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull?.toInt()

/** Shortens absolute paths inside the workspace or home directory. */
fun shortPath(path: String, cwd: String?): String {
    if (cwd != null && path.startsWith("$cwd/")) return path.substring(cwd.length + 1)
    return path.replace(Regex("^/home/[^/]+/"), "~/")
}

/** One line describing a tool call, for its collapsed header. */
fun toolSummary(name: String, args: JsonObject, cwd: String?): String = when (name) {
    "bash" -> args.str("command")?.lineSequence()?.firstOrNull() ?: ""
    "read" -> {
        val path = shortPath(args.str("path") ?: "", cwd)
        val offset = args.num("offset")
        val limit = args.num("limit")
        if (offset == null && limit == null) path else {
            val from = offset ?: 1
            "$path:$from${if (limit != null) "–${from + limit - 1}" else ""}"
        }
    }
    "edit", "write", "ls" -> shortPath(args.str("path") ?: "", cwd)
    "grep", "find" -> {
        val pattern = args.str("pattern") ?: ""
        val path = args.str("path")
        if (path != null) "$pattern  in ${shortPath(path, cwd)}" else pattern
    }
    "update_task" -> args.str("title") ?: args.str("id") ?: ""
    else -> args.values.firstNotNullOfOrNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.contentOrNull }
        ?.lineSequence()?.firstOrNull() ?: ""
}

private val EXT_LANG = mapOf(
    "ts" to "typescript", "tsx" to "tsx", "js" to "javascript", "mjs" to "javascript", "cjs" to "javascript",
    "jsx" to "jsx", "svelte" to "svelte", "py" to "python", "rs" to "rust", "go" to "go", "nix" to "nix",
    "sh" to "bash", "bash" to "bash", "fish" to "fish", "zsh" to "bash", "md" to "markdown", "json" to "json",
    "jsonl" to "json", "yaml" to "yaml", "yml" to "yaml", "toml" to "toml", "html" to "html", "css" to "css",
    "scss" to "scss", "sql" to "sql", "java" to "java", "kt" to "kotlin", "swift" to "swift", "c" to "c",
    "h" to "c", "cpp" to "cpp", "lua" to "lua", "dart" to "dart", "typ" to "typst", "xml" to "xml",
    "dockerfile" to "dockerfile",
)

fun langFromPath(path: String?): String {
    if (path == null) return "plaintext"
    val base = path.substringAfterLast('/').lowercase()
    if (base == "dockerfile") return "dockerfile"
    if (base == "makefile") return "makefile"
    return EXT_LANG[base.substringAfterLast('.', "")] ?: "plaintext"
}

/** Splits off the bracketed truncation notice pi's read and bash tools append. */
fun splitNotice(text: String): Pair<String, String?> {
    val m = Regex("\\n\\n\\[([^\\]\\n]+)\\]\\s*$").find(text) ?: return text to null
    return text.substring(0, m.range.first) to m.groupValues[1]
}

// ---------------------------------------------------------------- widgets

const val WIDGET_PREFIX = "@@kemiri-assistant-widget "

/** Card types the app draws (`src/lib/widgets/protocol.ts`). */
val WIDGET_TYPES = setOf(
    "weather.now", "weather.forecast", "weather.alerts", "weather.uv", "weather.comfort",
    "train.journeys", "train.board", "train.timetable", "train.seats", "train.ticket",
    "train.payment",
    "fuel.stations", "image", "artifact",
)

/** Hides widget lines in output shown while a command still runs. */
fun stripWidgetLines(text: String): String =
    if (WIDGET_PREFIX !in text) text else text.lines().filterNot { it.startsWith(WIDGET_PREFIX) }.joinToString("\n")

/** Cards the server stored on a tool result (`details.widgets`). */
fun widgetsOf(details: JsonElement?): List<JsonObject> {
    val widgets = (details as? JsonObject)?.get("widgets") as? JsonArray ?: return emptyList()
    return widgets.mapNotNull { w -> (w as? JsonObject)?.takeIf { it.str("type") in WIDGET_TYPES } }
}
