package dev.kemiri.assistant.ui.chat

import dev.kemiri.assistant.ui.components.windowWidthDp
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.ModelInfo
import dev.kemiri.assistant.data.ModelRef
import dev.kemiri.assistant.data.ThinkingLevel
import dev.kemiri.assistant.data.compact
import dev.kemiri.assistant.ui.components.Chip
import dev.kemiri.assistant.ui.components.Menu
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.textStyle

private val PROVIDER_LABELS = mapOf(
    "llama-swap" to "Local · llama-swap",
    "openai-codex" to "OpenAI Codex",
    "opencode-go" to "OpenCode Go",
    "claude-bridge" to "Claude",
)

fun providerLabel(provider: String) = PROVIDER_LABELS[provider] ?: provider

/** A choice in a menu: surface-2 when pressed or chosen, and a check for the chosen one. */
@Composable
fun MenuRow(selected: Boolean, onClick: () -> Unit, content: @Composable RowScope.() -> Unit) {
    val colors = AssistantTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val bg by animateColorAsState(if (selected || pressed) colors.surface2 else Color.Transparent, tween(150), label = "row")
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(bg)
            .clickable(interaction, indication = null, onClick = onClick).padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        content = content,
    )
}

@Composable
fun SectionLabel(text: String, modifier: Modifier = Modifier, icon: (@Composable () -> Unit)? = null) {
    Row(
        modifier.padding(start = 10.dp, end = 10.dp, top = 10.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        icon?.invoke()
        T(text.uppercase(), style = textStyle(0.6875f, weight = 600, letterSpacing = 0.025f), color = AssistantTheme.colors.fgSubtle)
    }
}

@Composable
private fun Checkmark(selected: Boolean) {
    Box(Modifier.width(16.dp)) {
        if (selected) Icon(Lucide.Check, size = 16.dp, tint = AssistantTheme.colors.accent2)
    }
}

/**
 * A picker's entry above its choices for taking another setting's (the
 * chats'), [value], picked when [on]; the picker's value is then that one.
 */
class Follow<T>(val label: String, val value: T, val on: Boolean, val select: () -> Unit)

/**
 * The model chip and its searchable list: favorites, then providers, local
 * models first. [alignEnd] and [below] place the list as [Menu]'s do.
 */
@Composable
fun ModelPicker(
    models: List<ModelInfo>,
    value: ModelRef?,
    onChange: (ModelInfo) -> Unit,
    modifier: Modifier = Modifier,
    alignEnd: Boolean = false,
    below: Boolean = false,
    follow: Follow<ModelRef>? = null,
) {
    val colors = AssistantTheme.colors
    var open by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    val current = models.firstOrNull { it.provider == value?.provider && it.id == value?.id }
    val favorites = stringResource(R.string.favorites)
    val wide = windowWidthDp() >= 640

    Menu(open, { open = it; if (!it) query = "" }, modifier, stringResource(R.string.choose_model), width = 416.dp, alignEnd = alignEnd, below = below, trigger = { toggle ->
        Chip(toggle, Modifier.widthIn(max = if (wide) 256.dp else 176.dp)) {
            if (follow?.on == true) {
                Icon(Lucide.Link, size = 14.dp, tint = colors.fgSubtle)
                T(follow.label, Modifier.weight(1f, fill = false), truncate = true)
            } else {
                Icon(Lucide.Cpu, size = 14.dp, tint = colors.accent2)
                T(current?.name ?: value?.id ?: stringResource(R.string.choose_model), Modifier.weight(1f, fill = false), truncate = true)
            }
            Icon(Lucide.ChevronDown, size = 12.dp, tint = colors.fgMuted.copy(alpha = 0.6f))
        }
    }) { close ->
        val groups = remember(models, query, favorites) {
            val q = query.trim().lowercase()
            val matches = models.filter { q.isEmpty() || "${it.name} ${it.id} ${it.provider} ${providerLabel(it.provider)}".lowercase().contains(q) }
            val result = mutableListOf<Pair<String, List<ModelInfo>>>()
            val favs = matches.filter { it.favorite }
            if (favs.isNotEmpty() && q.isEmpty()) result.add(favorites to favs)
            val byProvider = matches.groupBy { it.provider }
            // Local models first: they are the default and the reason this app exists.
            val providers = byProvider.keys.sortedWith { a, b ->
                when {
                    a == "llama-swap" -> -1
                    b == "llama-swap" -> 1
                    else -> providerLabel(a).compareTo(providerLabel(b))
                }
            }
            providers.forEach { result.add(providerLabel(it) to byProvider.getValue(it)) }
            result
        }
        val select = { model: ModelInfo -> onChange(model); query = ""; close() }
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(Lucide.Search, size = 16.dp, tint = colors.fgSubtle)
            Box(Modifier.weight(1f)) {
                if (query.isEmpty()) T(stringResource(R.string.search_models), style = Text.base, color = colors.fgSubtle)
                BasicTextField(
                    query,
                    { query = it },
                    Modifier.fillMaxWidth(),
                    textStyle = Text.base.copy(color = colors.fg),
                    cursorBrush = SolidColor(colors.accent2),
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
                    keyboardActions = KeyboardActions(onGo = { groups.firstOrNull { it.second.isNotEmpty() }?.second?.firstOrNull()?.let(select) }),
                )
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))
        LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(6.dp)) {
            if (follow != null && query.isBlank()) item(key = "follow") {
                MenuRow(follow.on, { follow.select(); query = ""; close() }) {
                    Icon(Lucide.Link, size = 16.dp, tint = colors.fgSubtle)
                    Column(Modifier.weight(1f)) {
                        T(follow.label, style = Text.sm.copy(fontWeight = FontWeight.Medium), truncate = true, color = colors.fg)
                        T("${follow.value.provider}/${follow.value.id}", style = textStyle(0.6875f, mono = true), color = colors.fgSubtle, truncate = true)
                    }
                    Checkmark(follow.on)
                }
            }
            if (groups.isEmpty()) item {
                T(stringResource(R.string.no_models), Modifier.fillMaxWidth().padding(24.dp), style = Text.sm.copy(textAlign = androidx.compose.ui.text.style.TextAlign.Center), color = colors.fgSubtle)
            }
            for ((label, list) in groups) {
                item(key = "g:$label") {
                    SectionLabel(label, icon = if (label == favorites) ({ Icon(Lucide.Star, size = 12.dp, tint = colors.fgSubtle) }) else null)
                }
                items(list, key = { "$label/${it.provider}/${it.id}" }) { model ->
                    val selected = follow?.on != true && model.provider == value?.provider && model.id == value?.id
                    MenuRow(selected, { select(model) }) {
                        Column(Modifier.weight(1f)) {
                            T(model.name, style = Text.sm.copy(fontWeight = FontWeight.Medium), truncate = true, color = colors.fg)
                            T(
                                (if (label == favorites) "${model.provider}/" else "") + model.id,
                                style = textStyle(0.6875f, mono = true),
                                color = colors.fgSubtle,
                                truncate = true,
                            )
                        }
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            if ("image" in model.input) Icon(Lucide.Image, size = 14.dp, tint = colors.fgSubtle)
                            if (model.reasoning) Icon(Lucide.Brain, size = 14.dp, tint = colors.fgSubtle)
                            T(
                                compact(model.contextWindow, 0),
                                Modifier.width(36.dp),
                                style = textStyle(0.6875f, mono = true).copy(textAlign = androidx.compose.ui.text.style.TextAlign.End),
                                color = colors.fgSubtle,
                            )
                            Checkmark(selected)
                        }
                    }
                }
            }
        }
    }
}

private val ORDER = ThinkingLevel.entries

/** Lit bars (of 4) for a level: a quick visual cue of how hard the model thinks. */
private fun intensity(level: ThinkingLevel) = when (level) {
    ThinkingLevel.Off -> 0
    ThinkingLevel.Minimal, ThinkingLevel.Low -> 1
    ThinkingLevel.Medium -> 2
    ThinkingLevel.High -> 3
    ThinkingLevel.XHigh, ThinkingLevel.Max -> 4
}

@Composable
fun levelLabel(level: ThinkingLevel) = stringResource(
    when (level) {
        ThinkingLevel.Off -> R.string.effort_off
        ThinkingLevel.Minimal -> R.string.effort_minimal
        ThinkingLevel.Low -> R.string.effort_low
        ThinkingLevel.Medium -> R.string.effort_medium
        ThinkingLevel.High -> R.string.effort_high
        ThinkingLevel.XHigh -> R.string.effort_xhigh
        ThinkingLevel.Max -> R.string.effort_max
    },
)

@Composable
private fun Bars(level: ThinkingLevel) {
    val colors = AssistantTheme.colors
    val lit = intensity(level)
    // `background-size: 400%`: each bar shows the gradient's first quarter, cyan into indigo.
    val grad = remember { Brush.horizontalGradient(listOf(colors.accent1, lerp(colors.accent1, colors.accent2, 0.625f))) }
    Row(Modifier.height(12.dp), horizontalArrangement = Arrangement.spacedBy(2.dp), verticalAlignment = Alignment.Bottom) {
        for (bar in 1..4) {
            Box(
                Modifier.width(3.dp).fillMaxHeight((35 + bar * 16) / 100f).clip(CircleShape)
                    .then(if (bar <= lit) Modifier.background(grad) else Modifier.background(colors.borderStrong)),
            )
        }
    }
}

/**
 * The effort chip: signal bars and the level, choosing among the model's
 * levels. Phones show the level's name only when [labeled].
 */
@Composable
fun EffortPicker(
    levels: List<ThinkingLevel>,
    value: ThinkingLevel,
    onChange: (ThinkingLevel) -> Unit,
    alignEnd: Boolean = false,
    below: Boolean = false,
    labeled: Boolean = false,
    follow: Follow<ThinkingLevel>? = null,
) {
    val colors = AssistantTheme.colors
    val sorted = levels.sortedBy { ORDER.indexOf(it) }
    if (sorted.size < 2 && (sorted.isEmpty() || sorted[0] == ThinkingLevel.Off)) return
    var open by remember { mutableStateOf(false) }
    val wide = windowWidthDp() >= 640
    val choosable = sorted.size >= 2 || follow != null
    Menu(open, { open = it }, title = stringResource(R.string.effort), width = 224.dp, alignEnd = alignEnd, below = below, trigger = { toggle ->
        Chip(toggle, enabled = choosable) {
            if (follow?.on == true) Icon(Lucide.Link, size = 12.dp, tint = colors.fgSubtle)
            Bars(value)
            if (wide || labeled) T(levelLabel(value))
            if (choosable) Icon(Lucide.ChevronDown, size = 12.dp, tint = colors.fgMuted.copy(alpha = 0.6f))
        }
    }) { close ->
        Column(Modifier.padding(6.dp)) {
            if (wide) SectionLabel(stringResource(R.string.effort))
            if (follow != null) {
                MenuRow(follow.on, { follow.select(); close() }) {
                    Icon(Lucide.Link, size = 14.dp, tint = colors.fgSubtle)
                    Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        T(follow.label, style = Text.sm.copy(fontWeight = FontWeight.Medium), color = colors.fg)
                        T("· ${levelLabel(follow.value)}", style = Text.sm, color = colors.fgSubtle)
                    }
                    Checkmark(follow.on)
                }
            }
            for (level in sorted) {
                val selected = follow?.on != true && level == value
                MenuRow(selected, { onChange(level); close() }) {
                    Bars(level)
                    T(levelLabel(level), Modifier.weight(1f), style = Text.sm.copy(fontWeight = FontWeight.Medium), color = colors.fg)
                    Checkmark(selected)
                }
            }
        }
    }
}
