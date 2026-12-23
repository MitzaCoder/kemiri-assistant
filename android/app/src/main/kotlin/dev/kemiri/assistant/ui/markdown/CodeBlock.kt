package dev.kemiri.assistant.ui.markdown

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.ui.components.CopyButton
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.textStyle
import kotlinx.coroutines.delay

private val CodeStyle = textStyle(0.8125f, 1.65f, mono = true)

/**
 * `.code-block` (tabs 4 wide, as `tab-size: 4`): a rounded panel with the language and a copy button, and
 * the code highlighted with the web's grammars and themes. [bare] drops the
 * frame, e.g. inside tool cards that have their own. While [streaming], the
 * newest characters show plain until the next highlight, at most every 120 ms.
 */
@Composable
fun CodeBlock(code: String, lang: String, modifier: Modifier = Modifier, streaming: Boolean = false, bare: Boolean = false) {
    val colors = AssistantTheme.colors
    val context = LocalContext.current
    var highlighted by remember(lang, colors.dark) { mutableStateOf<Pair<String, AnnotatedString>?>(null) }
    LaunchedEffect(code, lang, colors.dark) {
        if (streaming && highlighted != null) delay(120)
        Highlighter.highlight(context, code, lang, colors.dark)?.let { highlighted = code to it }
    }
    val text = highlighted.let { h ->
        when {
            h == null -> AnnotatedString(code.replace("\t", "    "))
            h.first == code -> h.second
            code.startsWith(h.first) -> buildAnnotatedString { append(h.second); append(code.substring(h.first.length).replace("\t", "    ")) }
            else -> AnnotatedString(code.replace("\t", "    "))
        }
    }
    val label = Highlighter.normalize(lang).let { if (it == "plaintext") "text" else it }
    val shape = RoundedCornerShape(14.dp)

    Column(
        if (bare) modifier else modifier.clip(shape).background(colors.surface).border(1.dp, colors.border, shape),
    ) {
        if (!bare) {
            Row(
                Modifier.fillMaxWidth().height(36.dp).padding(start = 14.dp, end = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                T(label.lowercase(), Modifier.weight(1f), style = textStyle(0.75f, mono = true), color = colors.fgSubtle)
                CopyButton({ code })
            }
            HorizontalDivider(thickness = 1.dp, color = colors.border)
        }
        Box(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
            Text(text, Modifier.padding(horizontal = 16.dp, vertical = 14.dp), style = CodeStyle, color = colors.fg, softWrap = false)
        }
    }
}
