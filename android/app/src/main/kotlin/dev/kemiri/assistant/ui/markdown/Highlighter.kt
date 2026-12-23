package dev.kemiri.assistant.ui.markdown

import android.content.Context
import android.util.Log
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.eclipse.tm4e.core.grammar.IGrammar
import org.eclipse.tm4e.core.grammar.IStateStack
import org.eclipse.tm4e.core.internal.grammar.tokenattrs.EncodedTokenAttributes
import org.eclipse.tm4e.core.registry.IGrammarSource
import org.eclipse.tm4e.core.registry.IRegistryOptions
import org.eclipse.tm4e.core.registry.IThemeSource
import org.eclipse.tm4e.core.registry.Registry
import java.time.Duration

/**
 * Syntax highlighting as the web does it with Shiki: the same TextMate
 * grammars and Catppuccin Latte/Mocha themes (exported by
 * `scripts/web-assets.mjs`), run by tm4e, the Java port of vscode-textmate.
 * Like the web's CSS, only colors are used, not font styles.
 */
object Highlighter {
    private const val DIR = "shiki"
    private const val TAG = "Highlighter"

    private val ALIASES = mapOf(
        "sh" to "bash", "shell" to "bash", "zsh" to "bash", "console" to "bash", "js" to "javascript",
        "ts" to "typescript", "py" to "python", "rb" to "ruby", "yml" to "yaml", "md" to "markdown", "rs" to "rust",
        "kt" to "kotlin", "c++" to "cpp", "jsonl" to "json", "text" to "plaintext", "txt" to "plaintext",
        "plain" to "plaintext",
    )

    /** The web's `normalizeLang`: first word, lower case, aliases resolved. */
    fun normalize(lang: String?): String {
        val name = lang?.trim()?.split(Regex("\\s+"))?.firstOrNull()?.lowercase().orEmpty()
        return ALIASES[name] ?: name.ifEmpty { "plaintext" }
    }

    private class Index(val scopes: Map<String, String>, val names: Map<String, String>, val injections: Map<String, List<String>>)

    private class Themed(val registry: Registry, val colors: List<String>) {
        val grammars = HashMap<String, IGrammar?>()
    }

    private val mutex = Mutex()
    private var index: Index? = null
    private val themes = HashMap<Boolean, Themed>()
    private val cache = object : LinkedHashMap<String, AnnotatedString>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, AnnotatedString>?) = size > 300
    }

    /** Opens an asset; tests read them from the source tree. */
    var open: (Context?, String) -> java.io.InputStream = { context, path -> context!!.assets.open(path) }

    /** Forgets loaded grammars, themes and highlighted code, for tests that change [open]. */
    internal fun reset() {
        index = null
        themes.clear()
        synchronized(cache) { cache.clear() }
    }

    private fun index(context: Context?): Index = index ?: run {
        val json = open(context, "$DIR/langs.json").reader().use { it.readText() }
        val root = kotlinx.serialization.json.Json.parseToJsonElement(json).jsonObject
        fun map(key: String) = (root[key] as JsonObject).mapValues { it.value.jsonPrimitive.content }
        Index(
            scopes = map("scopes"),
            names = map("names"),
            injections = (root["injections"] as JsonObject).mapValues { (_, v) -> v.jsonArray.map { it.jsonPrimitive.content } },
        ).also { index = it }
    }

    private fun themed(context: Context?, dark: Boolean): Themed = themes.getOrPut(dark) {
        val idx = index(context)
        val registry = Registry(object : IRegistryOptions {
            override fun getGrammarSource(scopeName: String): IGrammarSource? {
                val file = idx.scopes[scopeName] ?: return null
                return IGrammarSource.fromInputStream(open(context, "$DIR/langs/$file.json"), "$file.json", null)
            }

            override fun getInjections(scopeName: String): Collection<String>? = idx.injections[scopeName]
        })
        val theme = if (dark) "catppuccin-mocha" else "catppuccin-latte"
        registry.setTheme(IThemeSource.fromInputStream(open(context, "$DIR/$theme.json"), "$theme.json", null))
        Themed(registry, registry.colorMap)
    }

    private fun grammar(context: Context?, themed: Themed, lang: String): IGrammar? = themed.grammars.getOrPut(lang) {
        val idx = index(context)
        val file = idx.names[lang] ?: return@getOrPut null
        val scope = idx.scopes.entries.firstOrNull { it.value == file }?.key ?: return@getOrPut null
        runCatching { themed.registry.loadGrammar(scope) }.getOrNull()
    }

    /**
     * Highlights [code]; null for plain text or unknown languages, which
     * show uncolored, like Shiki's `plaintext`. A grammar tm4e fails on,
     * which it only finds out when first tokenizing, counts as unknown from
     * then on rather than crashing the app.
     */
    suspend fun highlight(context: Context?, code: String, lang: String, dark: Boolean): AnnotatedString? {
        val name = normalize(lang)
        if (name == "plaintext") return null
        val key = "$dark\u0000$name\u0000$code"
        synchronized(cache) { cache[key] }?.let { return it }
        return withContext(Dispatchers.Default) {
            mutex.withLock {
                val themed = themed(context, dark)
                val grammar = grammar(context, themed, name) ?: return@withLock null
                runCatching { tokenize(grammar, themed.colors, code) }
                    .onFailure { Log.w(TAG, "Cannot highlight $name", it); themed.grammars[name] = null }
                    .getOrNull()
            }
        }?.also { synchronized(cache) { cache[key] = it } }
    }

    private fun tokenize(grammar: IGrammar, colors: List<String>, code: String): AnnotatedString = buildAnnotatedString {
        var state: IStateStack? = null
        val lines = code.replace("\t", "    ").split("\n")
        for ((i, line) in lines.withIndex()) {
            val result = grammar.tokenizeLine2(line, state, Duration.ofMillis(200))
            val tokens = result.tokens
            var t = 0
            while (t < tokens.size) {
                val start = tokens[t]
                val end = if (t + 2 < tokens.size) tokens[t + 2] else line.length
                val color = colors.getOrNull(EncodedTokenAttributes.getForeground(tokens[t + 1]))
                val text = line.substring(start.coerceAtMost(line.length), end.coerceAtMost(line.length))
                if (color != null) withStyle(SpanStyle(color = parse(color))) { append(text) } else append(text)
                t += 2
            }
            state = result.ruleStack
            if (i < lines.lastIndex) append('\n')
        }
    }

    private fun parse(hex: String): Color {
        val v = hex.removePrefix("#")
        return when (v.length) {
            6 -> Color(0xFF000000 or v.toLong(16))
            8 -> Color((v.substring(6, 8) + v.substring(0, 6)).toLong(16))
            else -> Color.Unspecified
        }
    }
}
