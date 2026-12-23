package dev.kemiri.assistant.ui.markdown

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.BeforeClass
import org.junit.Test
import java.io.File

class HighlighterTest {
    companion object {
        @BeforeClass
        @JvmStatic
        fun assets() {
            Highlighter.open = { _, path -> File("src/main/assets/$path").inputStream() }
        }
    }

    private fun colors(code: String, lang: String, dark: Boolean = false): Map<String, String> {
        val text = runBlocking { Highlighter.highlight(null, code, lang, dark) }
        assertNotNull(text)
        return text!!.spanStyles.associate { text.text.substring(it.start, it.end) to "%08X".format(it.item.color.value.toLong() ushr 32) }
    }

    @Test
    fun colorsLikeShikiWithCatppuccinLatte() {
        // Colors as Shiki gives them for the web's /dev/markdown sample.
        val ts = colors("export function greet(name: string): string {", "typescript")
        println(ts)
        assertEquals("FF8839EF", ts["export"]) // mauve
        assertEquals("FF1E66F5", ts["greet"]) // blue
        assertEquals("FFE64553", ts["name"]) // maroon
        val bash = colors("cfr route --from Sinaia --to \"București Nord\"", "bash")
        println(bash)
        assertEquals("FF1E66F5", bash["cfr"])
        assertEquals("FF40A02B", bash["\"București Nord\""])
    }

    @Test
    fun everyBundledGrammarCompiles() {
        // tm4e compiles a grammar's rules on first use; one it cannot read
        // once crashed the app on opening a chat with such a code block.
        val names = Json.parseToJsonElement(File("src/main/assets/shiki/langs.json").readText()).jsonObject["names"]!!.jsonObject.keys
        val broken = names.filter { lang ->
            listOf(false, true).any { dark -> runBlocking { Highlighter.highlight(null, "x = 1 # a", lang, dark) } == null }
        }
        assertEquals(emptyList<String>(), broken)
    }

    @Test
    fun aGrammarTm4eFailsOnShowsUncolored() {
        // The xml grammar as Shiki ships it, with keys in captures that tm4e
        // takes for rules.
        Highlighter.reset()
        Highlighter.open = { _, path ->
            val text = File("src/main/assets/$path").readText()
            val broken = if (path.endsWith("langs/xml.json")) text.replaceFirst("\"captures\":{", "\"captures\":{\"name\":\"comment.block.xml\",") else text
            broken.byteInputStream()
        }
        try {
            assertNull(runBlocking { Highlighter.highlight(null, "<a><!-- b --></a>", "xml", false) })
            assertNull(runBlocking { Highlighter.highlight(null, "<a/>", "xml", false) })
        } finally {
            assets()
            Highlighter.reset()
        }
    }
}
