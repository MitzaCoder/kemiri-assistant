package dev.kemiri.assistant.ui.markdown

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.eclipse.tm4e.core.internal.oniguruma.impl.joni.JoniOnigRegExp
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/**
 * tm4e's regex engine, joni, drops patterns it cannot compile, and with them
 * the colors they give. `scripts/web-assets.mjs` rewrites the lookbehinds it
 * rejects; this checks that what the chat shows most compiles in full. Some
 * rules elsewhere use unbounded lookbehinds only JavaScript's engine takes.
 */
class GrammarsTest {
    private val common = setOf(
        "shellscript", "python", "typescript", "json", "jsonc", "yaml", "toml", "nix", "markdown", "go",
        "rust", "kotlin", "java", "html", "css", "sql", "fish", "c", "lua", "xml", "diff", "docker",
    )

    /** TypeScript's `using` declarations look behind without bound; only that rule goes uncolored. */
    private val known = listOf("(?!(?<![\$_[:alnum:]])(?:(?<=\\.\\.\\.)|(?<!\\.))(?:\\b(export)\\s+)?(?:\\b(declare)\\s+)?\\b\\b(using")

    private fun failures(file: File): List<String> {
        val out = mutableListOf<String>()
        fun walk(e: JsonElement) {
            when (e) {
                is JsonObject -> e.forEach { (k, v) ->
                    if (k in setOf("match", "begin", "end", "while") && v is JsonPrimitive) {
                        // End patterns' backreferences are filled in from the begin match before compiling.
                        val pattern = v.content.replace(Regex("\\\\[1-9]"), "x")
                        if (known.none { v.content.startsWith(it) }) {
                            runCatching { JoniOnigRegExp(pattern) }.onFailure { out += v.content.take(120) }
                        }
                    } else walk(v)
                }
                is JsonArray -> e.forEach(::walk)
                else -> Unit
            }
        }
        walk(Json.parseToJsonElement(file.readText()))
        return out
    }

    @Test
    fun commonLanguagesCompile() {
        val broken = File("src/main/assets/shiki/langs").listFiles()!!
            .filter { it.nameWithoutExtension in common }
            .associate { it.nameWithoutExtension to failures(it) }
            .filterValues { it.isNotEmpty() }
        assertEquals(emptyMap<String, List<String>>(), broken)
    }
}
