package dev.kemiri.assistant.ui.chat

import dev.kemiri.assistant.ui.LocalAssistantName
import dev.kemiri.assistant.ui.components.windowWidthDp
import dev.kemiri.assistant.ui.components.windowHeightDp
import android.graphics.ColorMatrixColorFilter
import android.graphics.RenderEffect
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.foundation.content.consume
import androidx.compose.foundation.content.contentReceiver
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asComposeRenderEffect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.ImageContent
import dev.kemiri.assistant.data.ModelInfo
import dev.kemiri.assistant.data.ModelRef
import dev.kemiri.assistant.data.ThinkingLevel
import dev.kemiri.assistant.ui.components.Chip
import dev.kemiri.assistant.ui.components.RoundButton
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.glass
import dev.kemiri.assistant.ui.components.shadowLg
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.mix
import dev.kemiri.assistant.ui.theme.textStyle
import kotlinx.coroutines.launch

enum class Behavior(val wire: String) { Steer("steer"), FollowUp("followUp") }

/** What the composer holds, so the chat can fill it (suggestions, a stopped run's queue). */
@Stable
class ComposerState(
    /** Whose composer: the chat's id, or `new` on the start page; dictation kept offline comes back here. */
    val key: String = "new",
) {
    val text = TextFieldState()
    val images = mutableStateListOf<ImageContent>()
    var behavior by mutableStateOf(Behavior.Steer)
    var sending by mutableStateOf(false)
    var notice by mutableStateOf<Pair<String, Boolean>?>(null)
    /** Set by voice input: phones have no room for the pickers next to the recording controls. */
    var recording by mutableStateOf(false)
    var transcribing by mutableStateOf(false)
    /** Ctrl+M and Esc from a hardware keyboard; set by voice input. */
    var toggleVoice: (() -> Unit)? = null
    var cancelVoice: (() -> Unit)? = null
    val focus = FocusRequester()

    fun setText(value: String, focus: Boolean = true) {
        text.setTextAndPlaceCursorAtEnd(value)
        if (focus) runCatching { this.focus.requestFocus() }
    }

    /** Puts dictated text at the cursor, spaced from its neighbours; never sends it. */
    fun insert(value: String) {
        val current = text.text.toString()
        val start = text.selection.min.coerceIn(0, current.length)
        val end = text.selection.max.coerceIn(0, current.length)
        val before = current.substring(0, start)
        val after = current.substring(end)
        val head = before + (if (before.isNotEmpty() && !before.last().isWhitespace()) " " else "") + value
        val full = head + (if (after.isNotEmpty() && !after.first().isWhitespace()) " " else "") + after
        text.edit {
            replace(0, length, full)
            selection = androidx.compose.ui.text.TextRange(head.length)
        }
    }
}

@Composable
fun rememberComposerState() = remember { ComposerState() }

private val SendShape = CircleShape

/**
 * The message box (`Composer.svelte`): glass, a hairline that lights up
 * with focus, model and effort chips, and send or stop. While a run goes,
 * a message steers it or queues as a follow-up, and the toggle picks which.
 * Like on the web's phones, Enter is a newline and sending is the button.
 */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
fun Composer(
    state: ComposerState,
    models: List<ModelInfo>,
    model: ModelRef?,
    thinkingLevel: ThinkingLevel,
    thinkingLevels: List<ThinkingLevel>,
    streaming: Boolean,
    disabled: Boolean,
    onModelChange: (ModelInfo) -> Unit,
    onThinkingChange: (ThinkingLevel) -> Unit,
    onSend: suspend (text: String, images: List<ImageContent>, behavior: Behavior) -> Boolean,
    onStop: () -> Unit,
    modifier: Modifier = Modifier,
    attachments: (@Composable () -> Unit)? = null,
    leading: (@Composable RowScope.() -> Unit)? = null,
    voice: (@Composable RowScope.() -> Unit)? = null,
) {
    val colors = AssistantTheme.colors
    val recording = state.recording
    val scope = rememberCoroutineScope()
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val border by animateColorAsState(if (focused) colors.accent2.mix(colors.border, 45f) else colors.border, tween(200), label = "composer-border")
    val maxHeight = (windowHeightDp() * 0.4f).dp
    val wide = windowWidthDp() >= 640
    val text = state.text.text
    val canSend = !state.sending && !disabled && (text.isNotBlank() || state.images.isNotEmpty())
    val context = androidx.compose.ui.platform.LocalContext.current
    val acceptsImages = models.firstOrNull { it.provider == model?.provider && it.id == model?.id }?.input?.contains("image") == true
    val imageFailed = stringResource(R.string.image_failed, "%s")

    fun send(behavior: Behavior = state.behavior) {
        if (!canSend) return
        val payload = state.text.text.toString() to state.images.toList()
        state.sending = true
        state.setText("", focus = false)
        state.images.clear()
        scope.launch {
            try {
                if (!onSend(payload.first, payload.second, behavior)) {
                    state.setText(payload.first, focus = false)
                    state.images.addAll(payload.second)
                }
            } finally {
                state.sending = false
            }
        }
    }

    val shape = RoundedCornerShape(28.dp)
    Column(modifier.fillMaxWidth().shadowLg(shape).glass(shape).border(1.dp, border, shape)) {
        AnimatedVisibility(state.notice != null, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
            val (message, error) = state.notice ?: ("" to false)
            T(message, Modifier.padding(start = 20.dp, end = 20.dp, top = 12.dp), style = Text.sm, color = if (error) colors.danger else colors.fgMuted)
        }
        attachments?.invoke()
        Box(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 16.dp, bottom = 8.dp)) {
            if (text.isEmpty()) {
                T(
                    when {
                        state.transcribing -> stringResource(R.string.voice_transcribing)
                        streaming && state.behavior == Behavior.Steer -> stringResource(R.string.placeholder_steer)
                        streaming -> stringResource(R.string.placeholder_follow_up)
                        else -> stringResource(R.string.placeholder, LocalAssistantName.current)
                    },
                    style = ComposerText,
                    color = colors.fgSubtle,
                    truncate = true,
                )
            }
            BasicTextField(
                state.text,
                Modifier.fillMaxWidth().heightIn(max = maxHeight).focusRequester(state.focus)
                    // A hardware keyboard sends with Enter (Alt+Enter queues a follow-up), and
                    // Shift+Enter is a newline; on-screen keyboards keep Enter for newlines.
                    .onPreviewKeyEvent { e ->
                        if (e.type != KeyEventType.KeyDown || e.nativeKeyEvent.device?.isVirtual != false) return@onPreviewKeyEvent false
                        when {
                            e.key == Key.Enter && !e.isShiftPressed -> { send(if (streaming && e.isAltPressed) Behavior.FollowUp else state.behavior); true }
                            e.key == Key.M && e.isCtrlPressed -> { state.toggleVoice?.invoke(); true }
                            e.key == Key.Escape && state.recording -> { state.cancelVoice?.invoke(); true }
                            else -> false
                        }
                    }
                    // Pasted images, and ones keyboards insert, join the attachments.
                    .then(
                        if (!acceptsImages) Modifier else Modifier.contentReceiver { content ->
                            content.consume { item ->
                                val uri = item.uri ?: return@consume false
                                if (context.contentResolver.getType(uri)?.startsWith("image/") != true) return@consume false
                                scope.launch {
                                    runCatching { toImageContent(context, uri) }
                                        .onSuccess { state.images.add(it) }
                                        .onFailure { state.notice = imageFailed.format(uri.lastPathSegment ?: "") to true }
                                }
                                true
                            }
                        },
                    ),
                textStyle = ComposerText.copy(color = colors.fg),
                cursorBrush = SolidColor(colors.accent2),
                lineLimits = TextFieldLineLimits.MultiLine(),
                interactionSource = interaction,
            )
        }

        Row(Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            // Hidden while recording: phones have no room for them next to the recording controls.
            Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                if (!recording) {
                    leading?.invoke(this)
                    ModelPicker(models, model, onModelChange, Modifier.weight(1f, fill = false))
                    EffortPicker(thinkingLevels, thinkingLevel, onThinkingChange)
                }
            }
            Spacer(Modifier.width(4.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                voice?.invoke(this)
                if (streaming) {
                    Chip(
                        { state.behavior = if (state.behavior == Behavior.Steer) Behavior.FollowUp else Behavior.Steer },
                        label = stringResource(if (state.behavior == Behavior.Steer) R.string.steer_hint else R.string.follow_up_hint),
                    ) {
                        AnimatedContent(state.behavior, transitionSpec = { fadeIn(tween(150)) togetherWith fadeOut(tween(100)) }, label = "behavior") { b ->
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                Icon(if (b == Behavior.Steer) Lucide.CornerDownRight else Lucide.ListOrdered, size = 14.dp)
                                if (wide) T(stringResource(if (b == Behavior.Steer) R.string.steer else R.string.follow_up))
                            }
                        }
                    }
                    RoundButton(onStop, label = stringResource(R.string.stop), modifier = Modifier.background(colors.fg, CircleShape)) {
                        Icon(Lucide.Square, size = 14.dp, tint = colors.bg, filled = true)
                    }
                }
                AnimatedVisibility(!recording && (!streaming || canSend), enter = scaleIn(initialScale = 0.6f) + fadeIn(), exit = scaleOut(targetScale = 0.6f) + fadeOut()) {
                    SendButton(canSend) { send() }
                }
            }
        }
    }
}

private val ComposerText = textStyle(1f, 1.625f)

/**
 * `background: var(--grad); background-size: 150%`: the button shows the
 * gradient's first two thirds, from cyan through indigo toward fuchsia.
 */
private val SendGradient = dev.kemiri.assistant.ui.theme.cssLinearGradient(
    120f,
    0f to dev.kemiri.assistant.ui.theme.Accent1,
    0.6f to dev.kemiri.assistant.ui.theme.Accent2,
    1f to androidx.compose.ui.graphics.lerp(dev.kemiri.assistant.ui.theme.Accent2, dev.kemiri.assistant.ui.theme.Accent3, 0.762f),
)

/** The gradient send button, glowing fuchsia; greyed and faded while there is nothing to send. */
@Composable
private fun SendButton(enabled: Boolean, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    val dim by animateFloatAsState(if (enabled) 0f else 1f, tween(200), label = "send-dim")
    val grey = remember {
        RenderEffect.createColorFilterEffect(ColorMatrixColorFilter(android.graphics.ColorMatrix().apply { setSaturation(0f) })).asComposeRenderEffect()
    }
    RoundButton(
        onClick,
        enabled = enabled,
        label = stringResource(R.string.send),
        modifier = Modifier
            .graphicsLayer {
                alpha = 1f - 0.65f * dim
                renderEffect = if (dim > 0.5f) grey else null
            }
            .dropShadow(SendShape, Shadow(radius = 14.dp, spread = (-4).dp, offset = DpOffset(0.dp, 4.dp), color = colors.accent3.fade(60f)))
            .background(SendGradient, SendShape),
    ) {
        Icon(Lucide.ArrowUp, size = 18.dp, tint = Color.White, strokeWidth = 2.5f)
    }
}
