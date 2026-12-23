package dev.kemiri.assistant.ui.chat

import dev.kemiri.assistant.ui.components.windowWidthDp
import dev.kemiri.assistant.ui.components.windowHeightDp
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.ContextUsage
import dev.kemiri.assistant.data.SubagentInfo
import dev.kemiri.assistant.data.Toast
import dev.kemiri.assistant.data.UiRequest
import dev.kemiri.assistant.data.compact
import dev.kemiri.assistant.ui.components.IconButton
import dev.kemiri.assistant.ui.components.Overlay
import dev.kemiri.assistant.ui.components.Scrim
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.glass
import dev.kemiri.assistant.ui.components.hairline
import dev.kemiri.assistant.ui.components.pressScale
import dev.kemiri.assistant.ui.components.shadowLg
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.JetBrainsMono
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.textStyle
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** How full the context window is: a ring filling up, turning amber then red. */
@Composable
fun ContextRing(usage: ContextUsage) {
    val colors = AssistantTheme.colors
    val raw = usage.percent ?: return
    val percent = raw.coerceIn(0.0, 100.0).toFloat()
    val progress by animateFloatAsState(percent / 100f, tween(500), label = "context")
    val color by animateColorAsState(
        when {
            percent > 85 -> colors.danger
            percent > 65 -> colors.warning
            else -> colors.accent2
        },
        label = "context-color",
    )
    val wide = windowWidthDp() >= 640
    // The web's tooltip, for accessibility.
    val title = stringResource(R.string.context_usage, compact(usage.tokens ?: 0), compact(usage.contextWindow), Math.round(percent).toString())
    Row(Modifier.padding(horizontal = 6.dp).semantics(mergeDescendants = true) { contentDescription = title }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Canvas(Modifier.size(18.dp)) {
            val r = 7.dp.toPx()
            val stroke = 2.25.dp.toPx()
            val box = Size(r * 2, r * 2)
            val topLeft = Offset(center.x - r, center.y - r)
            drawArc(colors.borderStrong, 0f, 360f, false, topLeft, box, style = Stroke(stroke))
            drawArc(color, -90f, 360f * progress, false, topLeft, box, style = Stroke(stroke, cap = StrokeCap.Round))
        }
        if (wide) T("${Math.round(percent)}%", style = Text.xs.copy(fontFeatureSettings = "tnum"), color = colors.fgSubtle)
    }
}

/** Notices from the server and extensions, sliding in at the top, in glass. */
@Composable
fun Toasts(toasts: List<Toast>, onDismiss: (Long) -> Unit) {
    if (toasts.isEmpty()) return
    Overlay {
        val colors = AssistantTheme.colors
        LazyColumn(
            Modifier.fillMaxWidth().zIndex(20f).windowInsetsPadding(WindowInsets.statusBars).padding(top = 12.dp, start = 12.dp, end = 12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
            userScrollEnabled = false,
        ) {
            items(toasts, key = { it.id }) { toast ->
                val shape = RoundedCornerShape(16.dp)
                val icon = when (toast.level) { "warning" -> Lucide.TriangleAlert; "error" -> Lucide.CircleAlert; else -> Lucide.Info }
                val tint = when (toast.level) { "warning" -> colors.warning; "error" -> colors.danger; else -> colors.accent2 }
                val state = remember { MutableTransitionState(false) }.apply { targetState = true }
                AnimatedVisibility(state, Modifier.animateItem(), enter = slideInVertically(spring(dampingRatio = 0.8f)) { -it / 2 } + fadeIn(tween(200))) {
                    Row(
                        Modifier.widthIn(max = 448.dp).fillMaxWidth().shadowLg(shape).glass(shape).hairline(shape).padding(start = 14.dp, end = 6.dp, top = 12.dp, bottom = 12.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Icon(icon, Modifier.padding(top = 2.dp), size = 16.dp, tint = tint)
                        T(toast.message, Modifier.weight(1f), style = Text.sm, color = colors.fg)
                        IconButton(Lucide.X, stringResource(R.string.dismiss), { onDismiss(toast.id) }, iconSize = 14.dp)
                    }
                }
            }
        }
    }
}

/**
 * An extension asking something (pi's select, confirm, input and editor):
 * a card over a dimmed screen, at the bottom on phones, scaling in. A
 * confirmation with a guard check shows [GuardBody].
 */
@Composable
fun UiDialog(request: UiRequest, subagent: SubagentInfo? = null, onRespond: (JsonObject) -> Unit) {
    Overlay {
        val colors = AssistantTheme.colors
        val cancel = { onRespond(buildJsonObject { put("cancelled", true) }) }
        BackHandler(onBack = cancel)
        val scrim = remember { MutableTransitionState(false) }.apply { targetState = true }
        val card = remember { MutableTransitionState(false) }.apply { targetState = true }
        val wide = windowWidthDp() >= 640
        Box(Modifier.fillMaxSize().zIndex(15f)) {
            Scrim(scrim, alpha = 0.45f) {}
            AnimatedVisibility(
                card,
                Modifier.align(if (wide) Alignment.Center else Alignment.BottomCenter),
                enter = fadeIn(tween(150)) + scaleIn(tween(180), initialScale = 0.96f),
                exit = fadeOut(tween(150)) + scaleOut(targetScale = 0.96f),
            ) {
                val shape = RoundedCornerShape(24.dp)
                Column(
                    Modifier.padding(12.dp).windowInsetsPadding(WindowInsets.navigationBars).imePadding()
                        .widthIn(max = 448.dp).fillMaxWidth().shadowLg(shape).clip(shape).background(colors.bg).hairline(shape).padding(20.dp),
                ) {
                    val confirm = request as? UiRequest.Confirm
                    val check = confirm?.check
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (check != null) Icon(Lucide.ShieldAlert, size = 14.dp, tint = colors.warning)
                        else Icon(Lucide.Puzzle, size = 14.dp, tint = colors.accent3)
                        T(
                            stringResource(if (check != null) R.string.guard_label else R.string.extension_request),
                            style = Text.xs.copy(fontWeight = FontWeight.SemiBold),
                            color = colors.fgSubtle,
                        )
                    }
                    Spacer(Modifier.height(4.dp))
                    T(check?.let { guardTitle(it) } ?: request.title, style = Text.lg.copy(fontWeight = FontWeight.SemiBold), color = colors.fg)
                    if (check != null && confirm.toolCallId != null) {
                        T(stringResource(R.string.guard_in_script), Modifier.padding(top = 4.dp), style = Text.xs, color = colors.fgSubtle)
                    }
                    if (check != null && confirm.subagentId != null) {
                        val label = subagent?.let { stringResource(R.string.guard_from_subagent, it.id, it.title) } ?: confirm.subagentId
                        T(label, Modifier.padding(top = 4.dp), style = Text.xs, color = colors.fgSubtle)
                    }
                    when (request) {
                        is UiRequest.Confirm if check != null -> GuardBody(check, onRespond)
                        is UiRequest.Confirm -> {
                            // Long, as when it shows a command to confirm: it scrolls, the buttons stay.
                            T(
                                request.message,
                                Modifier.padding(top = 8.dp).heightIn(max = (windowHeightDp() * 0.5f).dp).verticalScroll(rememberScrollState()),
                                style = Text.sm,
                                color = colors.fgMuted,
                            )
                            Buttons(Modifier.padding(top = 20.dp)) {
                                DialogButton(stringResource(R.string.no)) { onRespond(buildJsonObject { put("confirmed", false) }) }
                                DialogButton(stringResource(R.string.yes), primary = true) { onRespond(buildJsonObject { put("confirmed", true) }) }
                            }
                        }
                        is UiRequest.Select -> {
                            LazyColumn(Modifier.padding(top = 12.dp).heightIn(max = (windowHeightDp() * 0.5f).dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                items(request.options) { option -> OptionRow(option) { onRespond(buildJsonObject { put("value", option) }) } }
                            }
                            Buttons(Modifier.padding(top = 16.dp)) { DialogButton(stringResource(R.string.cancel), onClick = cancel) }
                        }
                        is UiRequest.Input, is UiRequest.Editor -> {
                            val editor = request is UiRequest.Editor
                            val field = rememberTextFieldState((request as? UiRequest.Editor)?.prefill ?: "")
                            val focus = remember { FocusRequester() }
                            LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
                            val fieldShape = RoundedCornerShape(12.dp)
                            Box(
                                Modifier.padding(top = 12.dp).fillMaxWidth().clip(fieldShape).background(colors.surface)
                                    .border(1.dp, colors.accent2, fieldShape).padding(horizontal = 14.dp, vertical = 10.dp),
                            ) {
                                val placeholder = (request as? UiRequest.Input)?.placeholder
                                if (field.text.isEmpty() && placeholder != null) T(placeholder, style = Text.base, color = colors.fgSubtle)
                                BasicTextField(
                                    field,
                                    Modifier.fillMaxWidth().focusRequester(focus).then(if (editor) Modifier.heightIn(min = 160.dp) else Modifier),
                                    textStyle = (if (editor) Text.sm.copy(fontFamily = JetBrainsMono) else Text.base).copy(color = colors.fg),
                                    cursorBrush = SolidColor(colors.accent2),
                                    lineLimits = if (editor) TextFieldLineLimits.MultiLine(8) else TextFieldLineLimits.SingleLine,
                                )
                            }
                            Buttons(Modifier.padding(top = 16.dp)) {
                                DialogButton(stringResource(R.string.cancel), onClick = cancel)
                                DialogButton(stringResource(R.string.submit), primary = true) { onRespond(buildJsonObject { put("value", field.text.toString()) }) }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Buttons(modifier: Modifier, content: @Composable () -> Unit) {
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) { content() }
}

/** `.btn`: a pill; the primary one on the gradient, or red with [danger]. */
@Composable
fun DialogButton(text: String, primary: Boolean = false, enabled: Boolean = true, danger: Boolean = false, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val shape = RoundedCornerShape(50)
    val bg by animateColorAsState(if (pressed && !primary) colors.surface2 else Color.Transparent, tween(150), label = "btn")
    Box(
        // `.btn:disabled { opacity: 0.6 }`
        Modifier.pressScale(interaction, 0.97f).alpha(if (enabled) 1f else 0.6f).height(40.dp).clip(shape)
            .then(
                when {
                    primary && danger -> Modifier.background(colors.danger)
                    primary -> Modifier.background(colors.grad())
                    else -> Modifier.background(bg).border(1.dp, colors.border, shape)
                },
            )
            .clickable(interaction, indication = null, enabled = enabled, onClick = onClick)
            .padding(horizontal = 18.dp),
        contentAlignment = Alignment.Center,
    ) {
        T(text, style = textStyle(0.875f, weight = 550), color = if (primary) Color.White else colors.fg)
    }
}

@Composable
private fun OptionRow(text: String, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val border by animateColorAsState(if (pressed) colors.accent2 else colors.border, tween(150), label = "option-border")
    val bg by animateColorAsState(if (pressed) colors.surface else Color.Transparent, tween(150), label = "option-bg")
    val shape = RoundedCornerShape(12.dp)
    T(
        text,
        Modifier.fillMaxWidth().clip(shape).background(bg).border(1.dp, border, shape)
            .clickable(interaction, indication = null, onClick = onClick).padding(horizontal = 14.dp, vertical = 10.dp),
        style = Text.sm,
        color = colors.fg,
    )
}
