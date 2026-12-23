package dev.kemiri.assistant.ui.chat

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.MediaRecorder
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import dev.kemiri.assistant.R
import androidx.compose.runtime.LaunchedEffect
import dev.kemiri.assistant.offline.unreachable
import dev.kemiri.assistant.app
import dev.kemiri.assistant.data.AssistantApi
import dev.kemiri.assistant.data.Settings
import dev.kemiri.assistant.ui.components.Chip
import dev.kemiri.assistant.ui.components.Menu
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/** Recording stops here; the server takes up to 10 minutes. */
const val MAX_RECORD_SECONDS = 5 * 60

/** Holding the button at least this long means push-to-talk; shorter is a tap. */
private const val HOLD_MS = 350L

/** The speech models dictation can use, all on the server's llama-swap (`src/lib/asr/engines.ts`). */
val ENGINES = listOf(
    Triple("canary", "Canary 1B v2", R.string.voice_engine_canary),
    Triple("parakeet", "Parakeet TDT 0.6B v3", R.string.voice_engine_parakeet),
    Triple("qwen3-asr", "Qwen3-ASR 1.7B", R.string.voice_engine_qwen),
    Triple("cohere-transcribe", "Cohere Transcribe", R.string.voice_engine_cohere),
)

enum class VoiceStatus { Idle, Recording, Transcribing }

/**
 * Voice input (`src/lib/chat/voice.svelte.ts`): record from the microphone
 * (or take an audio file), send it to `/api/transcribe`, and hand the text
 * back for review. Records Ogg/Opus, which the server's ffmpeg decodes.
 */
@Stable
class VoiceInput(
    private val composer: ComposerState,
    private val context: Context,
    private val api: AssistantApi,
    private val settings: Settings,
    private val scope: CoroutineScope,
    private val onText: (String) -> Unit,
    private val onNotice: (String, Boolean) -> Unit,
) {
    private var state by mutableStateOf(VoiceStatus.Idle)
    var status: VoiceStatus
        get() = state
        private set(value) {
            state = value
            composer.recording = value == VoiceStatus.Recording
            composer.transcribing = value == VoiceStatus.Transcribing
        }
    /** Seconds recorded so far. */
    var elapsed by mutableIntStateOf(0)
        private set
    /** The microphone's level, 0–1, for the button's ring. */
    var level by mutableFloatStateOf(0f)
        private set
    val engine get() = settings.voiceEngine.value

    private var recorder: MediaRecorder? = null
    private var file: File? = null
    private var ticker: Job? = null
    private var job: Job? = null

    fun notice(message: String, error: Boolean) = onNotice(message, error)

    fun composerKeys(toggle: () -> Unit) {
        composer.toggleVoice = toggle
        composer.cancelVoice = ::cancel
    }

    fun canRecord() = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    fun setEngine(id: String) {
        scope.launch { settings.setVoiceEngine(id) }
    }

    fun start() {
        if (status != VoiceStatus.Idle) return
        // the assistant stops reading aloud while the user speaks.
        context.app.speech.stop()
        val out = File.createTempFile("voice", ".ogg", context.cacheDir)
        val r = MediaRecorder(context).apply {
            setAudioSource(MediaRecorder.AudioSource.MIC)
            setOutputFormat(MediaRecorder.OutputFormat.OGG)
            setAudioEncoder(MediaRecorder.AudioEncoder.OPUS)
            setAudioChannels(1)
            setAudioSamplingRate(48_000)
            setAudioEncodingBitRate(32_000)
            setOutputFile(out)
        }
        try {
            r.prepare()
            r.start()
        } catch (e: Exception) {
            r.release()
            out.delete()
            onNotice(context.getString(R.string.voice_failed, e.message ?: e.javaClass.simpleName), true)
            return
        }
        recorder = r
        file = out
        elapsed = 0
        status = VoiceStatus.Recording
        val started = System.currentTimeMillis()
        ticker = scope.launch {
            while (isActive) {
                elapsed = ((System.currentTimeMillis() - started) / 1000).toInt()
                level = (runCatching { r.maxAmplitude }.getOrDefault(0) / 32767f).coerceIn(0f, 1f)
                if (elapsed >= MAX_RECORD_SECONDS) {
                    onNotice(context.getString(R.string.voice_limit, (MAX_RECORD_SECONDS / 60).toString()), false)
                    stop()
                }
                delay(80)
            }
        }
    }

    private fun finish(): File? {
        ticker?.cancel()
        level = 0f
        val r = recorder ?: return null
        recorder = null
        runCatching { r.stop() }
        r.release()
        return file.also { file = null }
    }

    /** Stop recording and transcribe what was captured. */
    fun stop() {
        val f = finish() ?: return
        if (f.length() == 0L) {
            f.delete()
            status = VoiceStatus.Idle
            return
        }
        transcribe { withContext(Dispatchers.IO) { f.readBytes().also { f.delete() } } to "audio/ogg" }
    }

    /** Throw away the recording, or abandon a transcription in flight. */
    fun cancel() {
        finish()?.delete()
        job?.cancel()
        status = VoiceStatus.Idle
    }

    fun transcribeFile(uri: Uri) {
        transcribe {
            withContext(Dispatchers.IO) {
                val resolver = context.contentResolver
                resolver.openInputStream(uri)!!.use { it.readBytes() } to (resolver.getType(uri) ?: "application/octet-stream")
            }
        }
    }

    /** What is being transcribed, to keep for later when the server is out of reach. */
    private var recorded: Pair<ByteArray, String>? = null

    private fun transcribe(read: suspend () -> Pair<ByteArray, String>) {
        recorded = null
        status = VoiceStatus.Transcribing
        job = scope.launch {
            try {
                val (bytes, type) = read()
                recorded = bytes to type
                val text = api.transcribe(bytes, type, engine).text.trim()
                if (text.isEmpty()) onNotice(context.getString(R.string.voice_no_speech), false) else onText(text)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                val kept = recorded
                if (kept != null && unreachable(e)) {
                    // Offline: kept, and written out here when the server is back, for the user to read over.
                    context.app.offline.voice.keep(composer.key, kept.first, kept.second)
                    onNotice(context.getString(R.string.voice_kept), false)
                } else onNotice(context.getString(R.string.voice_failed, e.message ?: e.javaClass.simpleName), true)
            } finally {
                status = VoiceStatus.Idle
            }
        }
    }
}

@Composable
fun rememberVoiceInput(api: AssistantApi, settings: Settings, composer: ComposerState): VoiceInput {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // Dictation kept offline, written out now: into the composer, never sent by itself.
    val voice = context.app.offline.voice
    val written = voice.texts[composer.key]
    LaunchedEffect(written) {
        if (written.isNullOrEmpty()) return@LaunchedEffect
        written.forEach(composer::insert)
        voice.taken(composer.key)
    }
    val failed = voice.notes.firstOrNull { it.chat == composer.key && it.error != null }
    val failedText = failed?.let { stringResource(R.string.voice_failed, it.error ?: "") }
    LaunchedEffect(failed) {
        if (failedText == null) return@LaunchedEffect
        composer.notice = failedText to true
        voice.dismissFailed(composer.key)
    }
    val mic = remember(composer) {
        VoiceInput(composer, context, api, settings, scope, onText = composer::insert, onNotice = { message, error ->
            composer.notice = message to error
            scope.launch {
                delay(if (error) 8000 else 4000)
                if (composer.notice?.first == message) composer.notice = null
            }
        })
    }
    // Leaving the chat must not leave the microphone recording: stop and release it, and drop the file.
    DisposableEffect(mic) { onDispose { mic.cancel() } }
    return mic
}

/**
 * The mic and its speech model (`VoiceControl.svelte`): tap to start and
 * stop, or hold to talk. While recording, the time, a cancel button, and a
 * red button to stop, with a ring that swells with your voice.
 */
@Composable
fun RowScope.VoiceControl(voice: VoiceInput) {
    val colors = AssistantTheme.colors
    val haptics = LocalHapticFeedback.current
    var menuOpen by remember { mutableStateOf(false) }
    val deniedMessage = stringResource(R.string.voice_mic_denied)
    val filePicker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri -> uri?.let(voice::transcribeFile) }
    var denied by remember { mutableStateOf(false) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) voice.start()
        else {
            denied = true
            voice.notice(deniedMessage, error = true)
        }
    }

    fun begin() {
        when {
            voice.canRecord() -> { haptics.performHapticFeedback(HapticFeedbackType.Confirm); voice.start() }
            // Without the microphone, take a recording from the phone instead, as the web does over plain HTTP.
            denied -> filePicker.launch("audio/*")
            else -> permission.launch(Manifest.permission.RECORD_AUDIO)
        }
    }

    // Ctrl+M starts or stops, Esc throws the recording away.
    androidx.compose.runtime.SideEffect {
        voice.composerKeys(toggle = {
            when (voice.status) {
                VoiceStatus.Idle -> begin()
                VoiceStatus.Recording -> voice.stop()
                else -> Unit
            }
        })
    }

    AnimatedContent(voice.status == VoiceStatus.Recording, transitionSpec = { (fadeIn() + scaleIn(initialScale = 0.8f)) togetherWith fadeOut() }, label = "voice") { recording ->
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (recording) {
                val blink by rememberInfiniteTransition(label = "rec").animateFloat(1f, 0.25f, infiniteRepeatable(tween(600), RepeatMode.Reverse), label = "rec-dot")
                Row(Modifier.padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Box(Modifier.graphicsLayer { alpha = blink }.size(8.dp).clip(CircleShape).background(colors.danger))
                    T("${voice.elapsed / 60}:${(voice.elapsed % 60).toString().padStart(2, '0')}", style = Text.sm.copy(fontFeatureSettings = "tnum"), color = colors.fgMuted)
                }
                Chip({ voice.cancel() }, Modifier.size(32.dp), padding = PaddingValues(0.dp), label = stringResource(R.string.voice_cancel)) { Icon(Lucide.X, size = 16.dp) }
            } else {
                Menu(menuOpen, { menuOpen = it }, title = stringResource(R.string.voice_engine), width = 288.dp, alignEnd = true, trigger = { toggle ->
                    Chip(toggle, Modifier.size(24.dp, 32.dp), padding = PaddingValues(0.dp), enabled = voice.status == VoiceStatus.Idle, label = stringResource(R.string.voice_engine)) {
                        Icon(Lucide.ChevronUp, size = 14.dp, tint = colors.fgMuted.copy(alpha = 0.7f))
                    }
                }) { close ->
                    Column(Modifier.padding(6.dp)) {
                        for ((id, label, description) in ENGINES) {
                            MenuRow(id == voice.engine, { voice.setEngine(id); close() }) {
                                Column(Modifier.weight(1f)) {
                                    T(label, style = Text.sm.copy(fontWeight = FontWeight.Medium), color = colors.fg)
                                    T(stringResource(description), style = Text.xs, color = colors.fgSubtle)
                                }
                                Box(Modifier.size(16.dp)) { if (id == voice.engine) Icon(Lucide.Check, size = 16.dp, tint = colors.accent2) }
                            }
                        }
                    }
                }
            }
        }
    }

    MicButton(voice, onPress = {
        when (voice.status) {
            VoiceStatus.Idle -> { begin(); true }
            VoiceStatus.Recording -> { haptics.performHapticFeedback(HapticFeedbackType.Confirm); voice.stop(); false }
            else -> false
        }
    }, onHoldRelease = { haptics.performHapticFeedback(HapticFeedbackType.Confirm); voice.stop() })
}

@Composable
private fun MicButton(voice: VoiceInput, onPress: () -> Boolean, onHoldRelease: () -> Unit) {
    val colors = AssistantTheme.colors
    val recording = voice.status == VoiceStatus.Recording
    val size by animateFloatAsState(if (recording) 36f else 32f, spring(dampingRatio = 0.6f, stiffness = 500f), label = "mic-size")
    val ring by animateFloatAsState(voice.level, spring(stiffness = 300f), label = "mic-level")
    val label = stringResource(
        when (voice.status) {
            VoiceStatus.Recording -> R.string.voice_stop
            VoiceStatus.Transcribing -> R.string.voice_transcribing
            else -> R.string.voice_record
        },
    )
    Box(
        Modifier.size(size.dp)
            .semantics { contentDescription = label }
            .pointerInput(voice) {
                awaitEachGesture {
                    awaitFirstDown()
                    val startedHere = onPress()
                    val downAt = System.currentTimeMillis()
                    waitForUpOrCancellation()
                    // Held long enough: push-to-talk ends on release.
                    if (startedHere && System.currentTimeMillis() - downAt >= HOLD_MS && voice.status == VoiceStatus.Recording) onHoldRelease()
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        if (recording) {
            Canvas(Modifier.size(size.dp)) {
                drawCircle(colors.danger.fade(25f), radius = size.dp.toPx() / 2 * (1f + 0.45f * ring))
            }
        }
        Box(
            Modifier.size(size.dp).clip(CircleShape).background(if (recording) colors.danger else Color.Transparent),
            contentAlignment = Alignment.Center,
        ) {
            AnimatedContent(voice.status, transitionSpec = { (fadeIn() + scaleIn(initialScale = 0.5f)) togetherWith (fadeOut() + scaleOut(targetScale = 0.5f)) }, label = "mic") { status ->
                when (status) {
                    VoiceStatus.Recording -> Icon(Lucide.Check, size = 18.dp, tint = Color.White, strokeWidth = 2.5f)
                    VoiceStatus.Transcribing -> Spinner(colors.fgMuted, 16.dp)
                    VoiceStatus.Idle -> Icon(Lucide.Mic, size = 16.dp, tint = colors.fgMuted)
                }
            }
        }
    }
}
