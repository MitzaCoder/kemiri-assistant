package dev.kemiri.assistant.ui.markdown

/**
 * Markdown clean-up before parsing, as the web does in `src/lib/markdown/parse.ts`:
 * LaTeX delimiters rewritten to dollars, and while a reply streams in,
 * unterminated syntax closed so it renders as it will once finished.
 */

private val FENCE_OR_CODE = Regex("(```[\\s\\S]*?(?:```|$)|~~~[\\s\\S]*?(?:~~~|$)|`[^`\\n]*`)")

/** `\( … \)` and `\[ … \]`, which many models emit, as `$ … $` and `$$ … $$`; code is left alone. */
fun normalizeMath(source: String): String {
    if ("\\(" !in source && "\\[" !in source) return source
    val out = StringBuilder()
    var last = 0
    fun prose(text: String) = text
        .replace(Regex("\\\\\\[([\\s\\S]+?)\\\\\\]")) { "\n$$\n${it.groupValues[1].trim()}\n$$\n" }
        .replace(Regex("\\\\\\(([\\s\\S]+?)\\\\\\)")) { "$${it.groupValues[1].trim()}$" }
    for (m in FENCE_OR_CODE.findAll(source)) {
        out.append(prose(source.substring(last, m.range.first))).append(m.value)
        last = m.range.last + 1
    }
    out.append(prose(source.substring(last)))
    return out.toString()
}

private val TABLE_ROW = Regex("^\\s*\\|.*$")
private val DELIMITER_CELL = Regex("^\\s*:?-*:?\\s*$")

private fun cells(row: String) = row.trim().removePrefix("|").removeSuffix("|").split("|")

private fun inFence(lines: List<String>): Boolean {
    var open = false
    for (line in lines) if (Regex("^ {0,3}(```|~~~)").containsMatchIn(line)) open = !open
    return open
}

/**
 * A table only parses once its `|---|` row is complete; until then, give a
 * trailing header row (and a partial delimiter) a full delimiter so the
 * table shows at once instead of raw pipes.
 */
fun completeStreamingTable(text: String): String {
    val lines = text.split("\n")
    // A single trailing newline only ends the header's line; a blank line ends the table.
    val body = if (lines.size > 1 && lines.last().isEmpty()) lines.dropLast(1) else lines
    val trailing = if (body.size < lines.size) listOf("") else emptyList()
    var start = body.size
    while (start > 0 && TABLE_ROW.matches(body[start - 1])) start--
    val rows = body.subList(start, body.size)
    if (rows.isEmpty() || rows.size > 2 || (start > 0 && body[start - 1].isNotBlank())) return text
    if (inFence(body.subList(0, start))) return text

    val header = rows[0]
    val all = cells(header)
    val columns = all.filterIndexed { i, cell -> cell.isNotBlank() || i < all.lastIndex }.size
    if (columns < 2) return text
    if (rows.size == 2) {
        val delimiter = cells(rows[1])
        if (!delimiter.all { DELIMITER_CELL.matches(it) }) return text
        if (delimiter.size >= columns && delimiter.all { '-' in it }) return text
    }
    val delimiter = "|" + " --- |".repeat(columns)
    val closedHeader = if (header.trimEnd().endsWith("|")) header else "$header |"
    return (body.subList(0, start) + closedHeader + delimiter + trailing).joinToString("\n")
}

/**
 * Closes what the last paragraph leaves open mid-stream, like remend with
 * `linkMode: 'text-only'`: code spans, bold, italics and strikethrough get
 * their closing marker, a half-written link shows as its text, a
 * half-written image is dropped, and an open `$`/`$$` math run is closed.
 */
fun completeInline(text: String): String {
    val fences = Regex("(?m)^ {0,3}(```|~~~)").findAll(text).count()
    if (fences % 2 == 1) return text // inside a code block, which parses to the end anyway
    val tailStart = text.lastIndexOf("\n\n").let { if (it < 0) 0 else it + 2 }
    var tail = text.substring(tailStart)
    if (tail.isBlank()) return text

    tail = tail
        .replace(Regex("!\\[[^\\]]*(\\]\\([^)]*)?$"), "")
        .replace(Regex("\\[([^\\]]*)\\]\\([^)]*$"), "$1")
        .replace(Regex("\\[([^\\]]*)$"), "$1")

    val ticks = Regex("`+").findAll(tail).count { it.value.length == 1 }
    if (ticks % 2 == 1) tail += "`"
    // Outside code spans from here on.
    val prose = tail.replace(Regex("`[^`]*`"), "")
    if (Regex("\\*\\*").findAll(prose).count() % 2 == 1) tail += "**"
    if (Regex("__").findAll(prose).count() % 2 == 1) tail += "__"
    if (Regex("~~").findAll(prose).count() % 2 == 1) tail += "~~"
    val singles = prose.replace("**", "").replace(Regex("(?m)^\\s*\\*\\s"), "")
    if (singles.count { it == '*' } % 2 == 1) tail = tail.trimEnd() + "*"
    val dollars = prose.replace("\\$", "")
    // `$$…$$` first, then `$…$`: whichever run is left open gets its closing marker.
    if (Regex("\\$\\$").findAll(dollars).count() % 2 == 1) tail += "\n$$"
    if (dollars.replace("$$", "").count { it == '$' } % 2 == 1) tail += "$"
    return text.substring(0, tailStart) + tail
}
