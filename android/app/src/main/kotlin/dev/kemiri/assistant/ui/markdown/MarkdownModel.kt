package dev.kemiri.assistant.ui.markdown

import androidx.compose.runtime.Immutable
import org.commonmark.ext.autolink.AutolinkExtension
import org.commonmark.ext.footnotes.FootnoteDefinition
import org.commonmark.ext.footnotes.FootnoteReference
import org.commonmark.ext.footnotes.FootnotesExtension
import org.commonmark.ext.gfm.strikethrough.Strikethrough
import org.commonmark.ext.gfm.strikethrough.StrikethroughExtension
import org.commonmark.ext.gfm.tables.TableBlock
import org.commonmark.ext.gfm.tables.TableCell
import org.commonmark.ext.gfm.tables.TableHead
import org.commonmark.ext.gfm.tables.TableRow
import org.commonmark.ext.gfm.tables.TablesExtension
import org.commonmark.ext.task.list.items.TaskListItemMarker
import org.commonmark.ext.task.list.items.TaskListItemsExtension
import org.commonmark.node.BlockQuote
import org.commonmark.node.BulletList
import org.commonmark.node.Code
import org.commonmark.node.CustomBlock
import org.commonmark.node.CustomNode
import org.commonmark.node.Emphasis
import org.commonmark.node.FencedCodeBlock
import org.commonmark.node.HardLineBreak
import org.commonmark.node.Heading
import org.commonmark.node.HtmlBlock
import org.commonmark.node.HtmlInline
import org.commonmark.node.Image
import org.commonmark.node.IndentedCodeBlock
import org.commonmark.node.Link
import org.commonmark.node.ListBlock
import org.commonmark.node.ListItem
import org.commonmark.node.Node
import org.commonmark.node.OrderedList
import org.commonmark.node.Paragraph
import org.commonmark.node.SoftLineBreak
import org.commonmark.node.StrongEmphasis
import org.commonmark.node.Text
import org.commonmark.node.ThematicBreak
import org.commonmark.parser.IncludeSourceSpans
import org.commonmark.parser.Parser
import org.commonmark.parser.SourceLine
import org.commonmark.parser.beta.InlineContentParser
import org.commonmark.parser.beta.InlineContentParserFactory
import org.commonmark.parser.beta.InlineParserState
import org.commonmark.parser.beta.ParsedInline
import org.commonmark.parser.block.AbstractBlockParser
import org.commonmark.parser.block.AbstractBlockParserFactory
import org.commonmark.parser.block.BlockContinue
import org.commonmark.parser.block.BlockStart
import org.commonmark.parser.block.MatchedBlockParser
import org.commonmark.parser.block.ParserState

// ------------------------------------------------------------------ model

const val STRONG = 1
const val EM = 2
const val STRIKE = 4
const val MARK = 8
const val KBD = 16
const val SUB = 32
const val SUP = 64
const val UNDERLINE = 128

/** Inline content, flattened into runs so HTML tags can switch styles on and off. */
@Immutable
sealed interface Inline {
    data class Run(val text: String, val styles: Int, val link: String?) : Inline
    data class CodeSpan(val text: String, val link: String?) : Inline
    data class Math(val latex: String) : Inline
    data class FootnoteRef(val number: Int) : Inline
    data class Img(val url: String, val alt: String) : Inline
}

/**
 * Whether an image shows in place. Only `data:` ones do; any other shows as
 * a link. A reply the model was steered into writing (see "Untrusted
 * content" in the web app's README) could put data in an image's URL, and
 * loading it would send the data there before anyone taps anything.
 */
fun loadsInline(url: String): Boolean = url.trimStart().startsWith("data:image/", ignoreCase = true)

enum class Align { Start, Center, End }

@Immutable
sealed interface Block {
    data class Para(val inlines: List<Inline>) : Block
    data class Head(val level: Int, val inlines: List<Inline>) : Block
    data class CodeBlock(val lang: String, val code: String, val closed: Boolean) : Block
    data class MathBlock(val latex: String) : Block
    data class Quote(val blocks: List<Block>) : Block
    /** GitHub's `> [!NOTE]` alerts, as marked-alert renders them. */
    data class Alert(val kind: String, val blocks: List<Block>) : Block
    data class Items(val ordered: Boolean, val start: Int, val tight: Boolean, val items: List<Item>) : Block
    data class Item(val blocks: List<Block>, val checked: Boolean?)
    data class Table(val aligns: List<Align>, val header: List<List<Inline>>, val rows: List<List<List<Inline>>>) : Block
    data object Rule : Block
    data class Footnotes(val items: List<Pair<Int, List<Block>>>) : Block
}

/** A top-level block and a key stable for its position, like the web's blocks. */
@Immutable
data class Keyed(val key: String, val block: Block)

// ----------------------------------------------------------------- math

/** `$$` on a line of its own opens display math, closed by another. */
private class MathBlockNode : CustomBlock() {
    var latex = ""
}

private class MathBlockParser : AbstractBlockParser() {
    private val node = MathBlockNode()
    private val lines = StringBuilder()
    private var done = false

    override fun getBlock() = node

    override fun tryContinue(state: ParserState): BlockContinue? {
        if (done) return BlockContinue.none()
        val line = state.line.content.toString()
        if (line.trim() == "$$") {
            done = true
            return BlockContinue.atIndex(line.length)
        }
        return BlockContinue.atIndex(state.index)
    }

    override fun addLine(line: SourceLine) {
        if (lines.isNotEmpty()) lines.append('\n')
        lines.append(line.content)
    }

    override fun closeBlock() {
        node.latex = lines.toString().trim()
    }

    class Factory : AbstractBlockParserFactory() {
        override fun tryStart(state: ParserState, matchedBlockParser: MatchedBlockParser): BlockStart? {
            val line = state.line.content.toString()
            if (state.indent >= 4 || line.substring(state.nextNonSpaceIndex).trim() != "$$") return BlockStart.none()
            return BlockStart.of(MathBlockParser()).atIndex(line.length)
        }
    }
}

private class MathInline(val latex: String) : CustomNode()

/**
 * `$…$` and `$$…$$` inline, like marked-katex-extension: no space inside the
 * dollars, and the closing one is followed by a space, punctuation or the end.
 * Anything else ("$500 million") is plain text: `ParsedInline.none()` is null.
 */
private class MathInlineParser : InlineContentParser {
    override fun tryParse(state: InlineParserState): ParsedInline? {
        val scanner = state.scanner()
        val before = scanner.peekPreviousCodePoint()
        if (before != 0 && !Character.isWhitespace(before) && before != '('.code) return ParsedInline.none()
        val dollars = scanner.matchMultiple('$')
        if (dollars > 2) return ParsedInline.none()
        val start = scanner.position()
        val text = StringBuilder()
        while (scanner.hasNext()) {
            val c = scanner.peek()
            if (c == '\n') return ParsedInline.none()
            if (c == '\\') {
                scanner.next()
                text.append('\\')
                if (scanner.hasNext()) { text.append(scanner.peek()); scanner.next() }
                continue
            }
            if (c == '$') {
                val closing = scanner.position()
                if (scanner.matchMultiple('$') == dollars && text.isNotEmpty() && !text.last().isWhitespace() && !text.first().isWhitespace()) {
                    val next = scanner.peek()
                    if (next == org.commonmark.parser.beta.Scanner.END || next.isWhitespace() || next in "?!.,:;)") {
                        return ParsedInline.of(MathInline(text.toString()), scanner.position())
                    }
                }
                scanner.setPosition(closing)
                return ParsedInline.none()
            }
            text.append(c)
            scanner.next()
        }
        scanner.setPosition(start)
        return ParsedInline.none()
    }

    class Factory : InlineContentParserFactory {
        override fun getTriggerCharacters() = setOf('$')
        override fun create() = MathInlineParser()
    }
}

// ---------------------------------------------------------------- parsing

private val parser: Parser = Parser.builder()
    .extensions(
        listOf(
            TablesExtension.create(),
            StrikethroughExtension.create(),
            TaskListItemsExtension.create(),
            AutolinkExtension.create(),
            FootnotesExtension.create(),
        ),
    )
    .customBlockParserFactory(MathBlockParser.Factory())
    .customInlineContentParserFactory(MathInlineParser.Factory())
    .includeSourceSpans(IncludeSourceSpans.BLOCKS)
    .build()

/** Converted blocks by their source text; cleared when it grows too big. */
private val cache = object : LinkedHashMap<String, Block>(256, 0.75f, true) {
    override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Block>?) = size > 2000
}

private val ALERT = Regex("^\\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\\]\\s*", RegexOption.IGNORE_CASE)

/**
 * Splits markdown into independently rendered top-level blocks (the web's
 * `toBlocks`). While streaming, unterminated syntax is closed first.
 */
fun toBlocks(source: String, streaming: Boolean): List<Keyed> {
    val text = normalizeMath(if (streaming) completeStreamingTable(completeInline(source)) else source)
    val lines = text.split("\n")
    val document = parser.parse(text)
    val converter = Converter(document)
    val blocks = mutableListOf<Keyed>()
    var node = document.firstChild
    while (node != null) {
        if (node !is FootnoteDefinition) {
            val raw = node.sourceSpans.joinToString("\n") { span ->
                lines.getOrNull(span.lineIndex)?.let { it.substring(span.columnIndex.coerceAtMost(it.length)) } ?: ""
            }
            val open = node is FencedCodeBlock && streaming && node.closingFenceLength == null
            val key = "${node.javaClass.simpleName}\u0000$open\u0000$raw"
            // Footnote numbers depend on the whole document, so blocks citing them are not cached.
            val block = if (converter.hasFootnotes) converter.block(node, streaming) else
                synchronized(cache) { cache[key] } ?: converter.block(node, streaming)?.also { synchronized(cache) { cache[key] = it } }
            if (block != null) blocks.add(Keyed(blocks.size.toString(), block))
        }
        node = node.next
    }
    converter.footnotes()?.let { blocks.add(Keyed(blocks.size.toString(), it)) }
    return blocks
}

private class Converter(document: Node) {
    private val definitions = HashMap<String, FootnoteDefinition>()
    private val numbers = LinkedHashMap<String, Int>()
    val hasFootnotes: Boolean

    init {
        var node = document.firstChild
        while (node != null) {
            if (node is FootnoteDefinition) definitions[node.label] = node
            node = node.next
        }
        hasFootnotes = definitions.isNotEmpty()
    }

    fun footnotes(): Block.Footnotes? {
        if (numbers.isEmpty()) return null
        // marked-footnote ends each note with a back-link, ↩.
        val items = numbers.mapNotNull { (label, n) ->
            definitions[label]?.let { n to withBackLink(children(it, false), n) }
        }
        return if (items.isEmpty()) null else Block.Footnotes(items)
    }

    private fun withBackLink(blocks: List<Block>, n: Int): List<Block> {
        val last = blocks.lastOrNull() as? Block.Para ?: return blocks
        return blocks.dropLast(1) + last.copy(inlines = last.inlines + Inline.Run(" ", 0, null) + Inline.Run("↩", 0, "#fnref-$n"))
    }

    private fun children(parent: Node, streaming: Boolean): List<Block> {
        val out = mutableListOf<Block>()
        var node = parent.firstChild
        while (node != null) {
            block(node, streaming)?.let(out::add)
            node = node.next
        }
        return out
    }

    fun block(node: Node, streaming: Boolean): Block? = when (node) {
        is Paragraph -> Block.Para(inlines(node))
        is Heading -> Block.Head(node.level, inlines(node))
        is FencedCodeBlock -> Block.CodeBlock(
            lang = node.info?.trim()?.split(Regex("\\s+"))?.firstOrNull() ?: "",
            code = node.literal.removeSuffix("\n"),
            closed = !streaming || node.closingFenceLength != null,
        )
        is IndentedCodeBlock -> Block.CodeBlock("", node.literal.removeSuffix("\n"), true)
        is MathBlockNode -> Block.MathBlock(node.latex)
        is BlockQuote -> quote(node, streaming)
        is ListBlock -> Block.Items(
            ordered = node is OrderedList,
            start = (node as? OrderedList)?.markerStartNumber ?: 1,
            tight = node.isTight,
            items = generateSequence(node.firstChild) { it.next }.filterIsInstance<ListItem>().map { item ->
                val marker = item.firstChild as? TaskListItemMarker
                    ?: (item.firstChild as? Paragraph)?.firstChild as? TaskListItemMarker
                Block.Item(children(item, streaming), marker?.isChecked)
            }.toList(),
        )
        is TableBlock -> table(node)
        is ThematicBreak -> Block.Rule
        // DOMPurify keeps harmless HTML on the web; here its text is what shows.
        is HtmlBlock -> stripTags(node.literal).trim().takeIf { it.isNotEmpty() }?.let {
            Block.Para(listOf(Inline.Run(it, 0, null)))
        }
        else -> null
    }

    private fun quote(node: BlockQuote, streaming: Boolean): Block {
        val blocks = children(node, streaming)
        val first = blocks.firstOrNull() as? Block.Para
        val lead = (first?.inlines?.firstOrNull() as? Inline.Run)?.text
        val match = lead?.let(ALERT::find) ?: return Block.Quote(blocks)
        val rest = first.inlines.toMutableList()
        rest[0] = Inline.Run(lead.substring(match.range.last + 1).trimStart(), 0, null)
        val trimmed = rest.dropWhile { it is Inline.Run && it.text.isBlank() }
        val body = if (trimmed.isEmpty()) blocks.drop(1) else listOf(Block.Para(trimmed)) + blocks.drop(1)
        return Block.Alert(match.groupValues[1].lowercase(), body)
    }

    private fun table(node: TableBlock): Block.Table {
        val aligns = mutableListOf<Align>()
        val header = mutableListOf<List<Inline>>()
        val rows = mutableListOf<List<List<Inline>>>()
        fun cells(row: Node) = generateSequence(row.firstChild) { it.next }.filterIsInstance<TableCell>().toList()
        for (section in generateSequence(node.firstChild) { it.next }) {
            for (row in generateSequence(section.firstChild) { it.next }.filterIsInstance<TableRow>()) {
                val list = cells(row)
                if (section is TableHead) {
                    list.forEach {
                        aligns.add(
                            when (it.alignment) {
                                TableCell.Alignment.CENTER -> Align.Center
                                TableCell.Alignment.RIGHT -> Align.End
                                else -> Align.Start
                            },
                        )
                        header.add(inlines(it))
                    }
                } else rows.add(list.map(::inlines))
            }
        }
        return Block.Table(aligns, header, rows)
    }

    fun inlines(parent: Node): List<Inline> {
        val out = mutableListOf<Inline>()
        walk(parent, 0, null, out, intArrayOf(0))
        return merge(out)
    }

    /** [html] holds styles switched on by inline HTML tags, shared across siblings. */
    private fun walk(parent: Node, styles: Int, link: String?, out: MutableList<Inline>, html: IntArray) {
        var node = parent.firstChild
        while (node != null) {
            val s = styles or html[0]
            when (node) {
                is Text -> out.add(Inline.Run(node.literal, s, link))
                is SoftLineBreak -> out.add(Inline.Run(" ", s, link))
                is HardLineBreak -> out.add(Inline.Run("\n", s, link))
                is Code -> out.add(Inline.CodeSpan(node.literal, link))
                is Emphasis -> walk(node, s or EM, link, out, html)
                is StrongEmphasis -> walk(node, s or STRONG, link, out, html)
                is Strikethrough -> walk(node, s or STRIKE, link, out, html)
                is Link -> walk(node, s, node.destination, out, html)
                is Image -> out.add(Inline.Img(node.destination, plain(node)))
                is MathInline -> out.add(Inline.Math(node.latex))
                is FootnoteReference -> {
                    if (node.label in definitions) out.add(Inline.FootnoteRef(numbers.getOrPut(node.label) { numbers.size + 1 }))
                    else out.add(Inline.Run("[^${node.label}]", s, link))
                }
                is TaskListItemMarker -> Unit
                is HtmlInline -> htmlTag(node.literal, html, out, s, link)
                else -> walk(node, s, link, out, html)
            }
            node = node.next
        }
    }

    private fun htmlTag(tag: String, html: IntArray, out: MutableList<Inline>, styles: Int, link: String?) {
        val m = Regex("^<(/?)([a-zA-Z0-9]+)").find(tag) ?: return
        val closing = m.groupValues[1] == "/"
        val bit = when (m.groupValues[2].lowercase()) {
            "b", "strong" -> STRONG
            "i", "em" -> EM
            "s", "del", "strike" -> STRIKE
            "mark" -> MARK
            "kbd" -> KBD
            "sub" -> SUB
            "sup" -> SUP
            "u", "ins" -> UNDERLINE
            "br" -> { out.add(Inline.Run("\n", styles, link)); return }
            else -> return
        }
        html[0] = if (closing) html[0] and bit.inv() else html[0] or bit
    }

    private fun plain(node: Node): String {
        val sb = StringBuilder()
        var child = node.firstChild
        while (child != null) {
            if (child is Text) sb.append(child.literal) else sb.append(plain(child))
            child = child.next
        }
        return sb.toString()
    }
}

/** Joins neighbouring runs with the same style and link. */
private fun merge(inlines: List<Inline>): List<Inline> {
    val out = mutableListOf<Inline>()
    for (inline in inlines) {
        val last = out.lastOrNull()
        if (inline is Inline.Run && last is Inline.Run && last.styles == inline.styles && last.link == inline.link) {
            out[out.lastIndex] = last.copy(text = last.text + inline.text)
        } else out.add(inline)
    }
    return out
}

private fun stripTags(html: String) = html.replace(Regex("<br\\s*/?>", RegexOption.IGNORE_CASE), "\n")
    .replace(Regex("<[^>]+>"), "")
    .replace("&nbsp;", " ").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&").replace("&quot;", "\"")
