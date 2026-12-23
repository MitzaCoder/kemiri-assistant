package dev.kemiri.assistant.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.Tags
import dev.kemiri.assistant.ui.components.Chip
import dev.kemiri.assistant.ui.components.IconButton
import dev.kemiri.assistant.ui.components.Menu
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.textStyle

/**
 * The chat's tags in its header (`TagEditor.svelte`): a tag button with
 * their count, opening a sheet to remove one, type a new one or pick one
 * other chats have.
 */
@Composable
fun TagsButton(tags: List<String>, known: List<String>, error: String?, onChange: (List<String>) -> Unit) {
    val colors = AssistantTheme.colors
    var open by remember { mutableStateOf(false) }
    Menu(open, { open = it }, title = stringResource(R.string.chat_tags), width = 288.dp, alignEnd = true, below = true, trigger = { toggle ->
        Box {
            IconButton(Lucide.Tag, stringResource(R.string.chat_tags), toggle, size = 36.dp, iconSize = 18.dp, tint = if (tags.isEmpty()) colors.fgSubtle else colors.accent2)
            if (tags.isNotEmpty()) {
                Box(
                    Modifier.align(Alignment.TopEnd).padding(top = 4.dp, end = 4.dp).size(14.dp).clip(CircleShape).background(colors.accent2),
                    contentAlignment = Alignment.Center,
                ) {
                    T(tags.size.toString(), style = textStyle(0.5625f, weight = 700), color = androidx.compose.ui.graphics.Color.White)
                }
            }
        }
    }) {
        TagEditor(tags, known, error, onChange)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TagEditor(tags: List<String>, known: List<String>, error: String?, onChange: (List<String>) -> Unit) {
    val colors = AssistantTheme.colors
    val field = rememberTextFieldState()
    val draft = field.text.toString()
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    fun add(text: String) {
        val tag = Tags.normalize(text)
        field.clearText()
        if (tag == null || tag in tags || tags.size >= Tags.MAX) return
        onChange(tags + tag)
    }
    val typed = Tags.normalize(draft)
    val suggestions = known.filter { it !in tags && (draft.isBlank() || it.contains(typed ?: draft.trim().lowercase())) }.take(12)

    Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (tags.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                for (tag in tags) {
                    val label = tagLabel(tag)
                    Row(
                        Modifier.height(28.dp).clip(CircleShape).background(colors.accent2.fade(12f)).padding(start = 10.dp, end = 2.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        T(label, style = Text.xs.copy(fontWeight = FontWeight.Medium), color = colors.fg)
                        IconButton(Lucide.X, stringResource(R.string.chat_tag_remove, label), { onChange(tags - tag) }, size = 24.dp, iconSize = 12.dp)
                    }
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val shape = RoundedCornerShape(10.dp)
            Box(
                Modifier.weight(1f).height(36.dp).background(colors.bg, shape)
                    .border(1.dp, if (focused) colors.accent2 else colors.border, shape).padding(horizontal = 10.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                if (draft.isEmpty()) T(stringResource(R.string.chat_tags_add), style = Text.sm, color = colors.fgSubtle)
                BasicTextField(
                    field,
                    Modifier.fillMaxWidth(),
                    enabled = tags.size < Tags.MAX,
                    textStyle = Text.sm.copy(color = colors.fg),
                    cursorBrush = SolidColor(colors.accent2),
                    lineLimits = TextFieldLineLimits.SingleLine,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    onKeyboardAction = { add(draft) },
                    interactionSource = interaction,
                )
            }
            IconButton(Lucide.Plus, stringResource(R.string.chat_tags_add), { add(draft) }, size = 36.dp, iconSize = 16.dp, enabled = typed != null)
        }
        if (suggestions.isNotEmpty()) {
            T(stringResource(R.string.chat_tags_suggested).uppercase(), style = textStyle(0.6875f, weight = 600, letterSpacing = 0.025f), color = colors.fgSubtle)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                for (tag in suggestions) {
                    val shape = CircleShape
                    Chip({ add(tag) }, Modifier.border(1.dp, colors.borderStrong, shape), height = 28.dp) {
                        T(tagLabel(tag), style = Text.xs)
                    }
                }
            }
        }
        T(stringResource(R.string.chat_tags_hint), style = Text.xs, color = colors.fgSubtle)
        if (error != null) T(stringResource(R.string.chat_tags_failed, error), style = Text.xs, color = colors.danger)
    }
}
