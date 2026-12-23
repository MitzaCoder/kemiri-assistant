package dev.kemiri.assistant.ui.chat

import dev.kemiri.assistant.ui.components.windowWidthDp
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.spring
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import dev.kemiri.assistant.app
import androidx.compose.runtime.produceState
import kotlinx.coroutines.withContext
import kotlinx.coroutines.Dispatchers
import dev.kemiri.assistant.offline.ChangeQueue
import dev.kemiri.assistant.offline.ChatModel
import dev.kemiri.assistant.offline.NewChat
import dev.kemiri.assistant.offline.Outcome
import dev.kemiri.assistant.offline.SendMessage
import dev.kemiri.assistant.offline.changeId
import dev.kemiri.assistant.offline.isLocal
import dev.kemiri.assistant.offline.localId
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.ChatState
import dev.kemiri.assistant.data.ModelInfo
import dev.kemiri.assistant.data.ThinkingLevel
import dev.kemiri.assistant.data.TranscriptItem
import dev.kemiri.assistant.data.UiRequest
import dev.kemiri.assistant.data.UserMessage
import dev.kemiri.assistant.data.buildTranscript
import dev.kemiri.assistant.data.images
import dev.kemiri.assistant.data.toolResults
import dev.kemiri.assistant.data.userText
import dev.kemiri.assistant.data.waitingSubagents
import dev.kemiri.assistant.ui.AppViewModel
import dev.kemiri.assistant.data.Tags
import dev.kemiri.assistant.ui.Route
import dev.kemiri.assistant.ui.artifacts.LocalOpenArtifact
import dev.kemiri.assistant.ui.SettingsSection
import dev.kemiri.assistant.ui.components.IconButton
import dev.kemiri.assistant.ui.components.Orb
import dev.kemiri.assistant.ui.components.Pressable
import dev.kemiri.assistant.ui.components.ShimmerText
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.glass
import dev.kemiri.assistant.ui.components.hairline
import dev.kemiri.assistant.ui.components.rise
import dev.kemiri.assistant.ui.components.shadowLg
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.textStyle
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.UUID

/** Controls the screen's header needs from the layout around it. */
data class Chrome(
    /** Opens the drawer (phones) or shows the hidden sidebar (tablets); null when the sidebar shows. */
    val onMenu: (() -> Unit)?,
    val menuIsSidebar: Boolean,
    /** The new-chat button shows unless the sidebar has one. */
    val showNewChat: Boolean,
)

/** A page's top bar (`PageHeader.svelte`): the drawer or sidebar button, a title, and actions on the right. */
@Composable
fun PageHeader(
    chrome: Chrome,
    title: String,
    leading: @Composable () -> Unit = {},
    actions: @Composable () -> Unit = {},
) {
    Column(Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.statusBars)) {
        Row(
            Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            chrome.onMenu?.let { onMenu ->
                if (chrome.menuIsSidebar) IconButton(Lucide.PanelLeft, stringResource(R.string.show_sidebar), onMenu, size = 36.dp, iconSize = 18.dp)
                else IconButton(Lucide.Menu, stringResource(R.string.show_chats), onMenu, size = 36.dp, iconSize = 20.dp)
            }
            leading()
            T(title, Modifier.weight(1f).padding(horizontal = 6.dp), style = textStyle(0.9375f, weight = 600), color = AssistantTheme.colors.fg, truncate = true)
            actions()
        }
        OfflineLine(Modifier.padding(horizontal = 18.dp).padding(bottom = 4.dp))
    }
}

/**
 * While the server is out of reach, says so and since when what shows is
 * the phone's copy (its last sync); nothing otherwise.
 */
@Composable
fun OfflineLine(modifier: Modifier = Modifier) {
    val offline = LocalContext.current.app.offline
    AnimatedVisibility(!offline.reachable, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
        val synced = offline.syncedAt
        T(
            if (synced != null) stringResource(R.string.offline_banner, timeText(synced)) else stringResource(R.string.offline_banner_never),
            modifier,
            style = Text.xs,
            color = AssistantTheme.colors.warning,
            truncate = true,
        )
    }
}

/**
 * A chat, or the start page when [id] is null (`ChatView.svelte`): the
 * header, the transcript following new output while at the bottom, and the
 * composer with the queue and extension statuses above it.
 */
@Composable
fun ChatScreen(vm: AppViewModel, id: String?, chrome: Chrome, composerExtras: ComposerExtras = ComposerExtras()) {
    val colors = AssistantTheme.colors
    val catalog = vm.catalog
    val chat: ChatState? = remember(id) { id?.let(vm::chat) }
    val composer = remember(id) { ComposerState(id ?: "new") }
    LaunchedEffect(id) { vm.takeDraft(id ?: "new")?.let { composer.setText(it) } }
    val scope = rememberCoroutineScope()
    val list = rememberLazyListState()
    var startError by remember(id) { mutableStateOf<String?>(null) }

    if (chat != null) ChatLifecycle(vm, chat)

    val model = if (chat != null) chat.model else vm.draftModel
    val thinkingLevel = if (chat != null) chat.thinkingLevel else vm.draftLevel
    val thinkingLevels = if (chat?.loaded == true) chat.thinkingLevels else vm.findModel(vm.draftModel)?.levels ?: emptyList()

    val items by remember(chat) {
        derivedStateOf { if (chat == null) emptyList() else buildTranscript(chat.messages, chat.streamingMessage) }
    }
    val results by remember(chat) { derivedStateOf { if (chat == null) emptyMap() else toolResults(chat.messages) } }
    val lastTurn = items.lastOrNull { it is TranscriptItem.Turn }?.key
    val waiting = if (chat == null) emptyList() else vm.offline.queued(chat.id)
    val empty = chat == null || (chat.loaded && items.isEmpty() && chat.pendingPrompt == null && waiting.isEmpty())
    val newChat = stringResource(R.string.new_chat)
    val title = when {
        chat == null -> ""
        chat.name != null -> chat.name!!
        else -> {
            val first = chat.messages.firstOrNull { it is UserMessage } as? UserMessage
            (first?.let(::userText) ?: chat.pendingPrompt?.text ?: waiting.firstOrNull()?.text)?.replace(Regex("\\s+"), " ")?.trim()?.take(80)?.ifEmpty { null } ?: newChat
        }
    }
    val working = chat != null && chat.isStreaming && chat.streamingMessage == null && chat.runningTools.isEmpty()
    val stick by remember { derivedStateOf { list.firstVisibleItemIndex == 0 && list.firstVisibleItemScrollOffset < 200 } }
    val modelName = { provider: String, modelId: String -> vm.catalog?.models?.firstOrNull { it.provider == provider && it.id == modelId }?.name ?: modelId }

    fun clampLevel(info: ModelInfo, level: ThinkingLevel): ThinkingLevel = when {
        level in info.levels -> level
        ThinkingLevel.Medium in info.levels -> ThinkingLevel.Medium
        else -> info.levels.lastOrNull() ?: ThinkingLevel.Off
    }

    val needsYou = stringResource(R.string.needs_you_toast)
    /** A chat's model or effort: at once, or when the network is back, shown meanwhile. */
    fun changeChat(model: ModelInfo? = null, level: ThinkingLevel? = null) {
        val c = chat ?: return
        if (isLocal(c.id)) {
            vm.offline.queue.changeNewChat(c.id, model?.ref, level?.wire)
            c.assume(model?.ref, level, model?.levels)
            return
        }
        scope.launch {
            when (val o = vm.offline.submit(ChatModel(changeId(), System.currentTimeMillis(), c.id, model?.ref, level?.wire))) {
                is Outcome.Queued -> c.assume(model?.ref, level, model?.levels)
                is Outcome.Refused -> c.toast(o.message, "error")
                else -> {}
            }
        }
    }
    val onModelChange: (ModelInfo) -> Unit = { info ->
        if (chat == null) {
            vm.draftModel = info.ref
            vm.draftLevel = clampLevel(info, vm.draftLevel)
        } else changeChat(model = info)
    }
    val onThinkingChange: (ThinkingLevel) -> Unit = { level ->
        if (chat == null) vm.draftLevel = level else changeChat(level = level)
    }
    val onSend: suspend (String, List<dev.kemiri.assistant.data.ImageContent>, Behavior) -> Boolean = { text, images, behavior ->
        // Asked for alongside the rest; usually at hand, since it is watched.
        val locating = scope.async { composerExtras.locate() }
        val made = System.currentTimeMillis()
        val offline = vm.offline
        // Kept in the queue's files until the server has them, so a message written offline keeps its images.
        val kept = withContext(Dispatchers.IO) {
            images.map { offline.queue.keepImage(android.util.Base64.decode(it.data, android.util.Base64.DEFAULT), it.mimeType) }
        }
        suspend fun message(to: String, behavior: String? = null) = SendMessage(changeId(), made, to, text, kept, behavior, locating.await())
        if (chat == null) {
            startError = null
            val draft = vm.draftModel
            if (draft == null) false else {
                val local = localId()
                when (val o = offline.submit(NewChat(changeId(), made, local, draft, vm.draftLevel.wire))) {
                    is Outcome.Sent -> {
                        val newId = o.result as String
                        vm.handoff(newId, text, images)
                        val sent = offline.submit(message(newId))
                        if (sent is Outcome.Refused) startError = sent.message
                        vm.backStack.add(Route.Chat(newId))
                        vm.refreshSessions()
                        sent !is Outcome.Refused
                    }
                    is Outcome.Queued -> {
                        // Offline: the chat and its first message wait for the network, shown meanwhile.
                        offline.submit(message(local))
                        vm.backStack.add(Route.Chat(local))
                        true
                    }
                    is Outcome.Refused -> {
                        offline.queue.remove(message(local))
                        startError = o.message
                        false
                    }
                    is Outcome.NeedsDecision -> false
                }
            }
        } else {
            if (!chat.isStreaming) chat.pendingPrompt = dev.kemiri.assistant.data.PendingPrompt(text, images)
            list.animateScrollToItem(0)
            when (val o = offline.submit(message(chat.id, behavior.wire))) {
                is Outcome.Sent -> true
                // Shown as waiting to be sent instead.
                is Outcome.Queued -> { chat.pendingPrompt = null; true }
                is Outcome.Refused -> { chat.pendingPrompt = null; chat.toast(o.message, "error"); false }
                is Outcome.NeedsDecision -> { chat.pendingPrompt = null; chat.toast(needsYou, "error"); true }
            }
        }
    }
    val onStop = {
        if (chat != null) scope.launch {
            runCatching { vm.api.abort(chat.id) }
                .onSuccess { restored ->
                    if (restored.isNotEmpty()) {
                        val current = composer.text.text.toString().trim()
                        composer.setText((restored + listOfNotNull(current.ifEmpty { null })).joinToString("\n\n"))
                    }
                }
                .onFailure { chat.toast(it.message ?: "$it", "error") }
        }
    }

    Column(Modifier.fillMaxSize().imePadding()) {
        val summary = vm.sessions?.firstOrNull { it.id == id }
        val known = remember(vm.sessions) { Tags.count(vm.sessions ?: emptyList()).map { it.first } }
        Header(title, chat, chrome, onNewChat = { vm.navigate(Route.Home) }) {
            if (id != null && summary != null) TagsButton(summary.tags, known, vm.tagsError) { vm.setTags(id, it) }
        }

        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val wide = maxWidth >= 640.dp
            val side = ((maxWidth - 768.dp) / 2).coerceAtLeast(0.dp) + if (wide) 24.dp else 16.dp
            when {
                catalog == null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    val error = vm.catalogError
                    if (error == null) Orb(size = 36.dp, active = true)
                    else Offline(error, onRetry = vm::load, onSettings = composerExtras.onSettings)
                }
                empty -> Column(
                    Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = side),
                    verticalArrangement = Arrangement.Center,
                ) { EmptyState(onPick = { composer.setText(it) }) }
                !chat!!.loaded -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Orb(size = 36.dp, active = true) }
                else -> CompositionLocalProvider(LocalOpenArtifact provides { artifactId -> vm.push(Route.Artifact(artifactId, id)) }) {
                    LazyColumn(
                        state = list,
                    reverseLayout = true,
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(start = side, end = side, top = 8.dp, bottom = 32.dp),
                    verticalArrangement = Arrangement.spacedBy(24.dp),
                ) {
                    // Written offline, not sent yet: newest at the bottom, under the transcript.
                    items(waiting.asReversed(), key = { "queued:${it.id}" }) { m -> QueuedMessage(m, vm.offline.queue, Modifier.rise("queued:${m.id}")) }
                    if (working || chat.pendingPrompt != null || chat.retry != null || chat.compacting) {
                        item(key = "working") { Working(chat, Modifier.rise("working")) }
                    }
                    chat.pendingPrompt?.let { pending ->
                        item(key = "pending") {
                            UserMessage(pending.text, pending.images, null, Modifier.rise("pending"), pending = true)
                        }
                    }
                    items(items.asReversed(), key = { it.key }, contentType = { it::class }) { item ->
                        val modifier = Modifier.rise(item.key)
                        when (item) {
                            is TranscriptItem.User -> UserMessage(
                                userText(item.message),
                                item.message.content.images(),
                                item.message.timestamp,
                                modifier,
                                onTasks = { vm.navigate(Route.Tasks) },
                                onCheckins = { vm.navigate(Route.Settings(SettingsSection.Checkins)) },
                            )
                            is TranscriptItem.Turn -> AssistantTurn(
                                item.messages, item.streaming, results, chat.runningTools, chat.cwd, modelName,
                                latest = item.key == lastTurn, modifier = modifier,
                                chat = chat?.id?.takeUnless(::isLocal), title = title,
                                nestedCalls = chat.nestedCalls.calls,
                                waiting = chat.uiRequests.mapNotNull { (it as? UiRequest.Confirm)?.toolCallId }.toSet(),
                            )
                            else -> EventCard(item, modifier)
                        }
                    }
                }
                }
            }

            androidx.compose.animation.AnimatedVisibility(
                chat?.loaded == true && items.isNotEmpty() && !stick,
                Modifier.align(Alignment.BottomCenter).padding(bottom = 12.dp),
                enter = fadeIn() + scaleIn(initialScale = 0.6f),
                exit = fadeOut() + scaleOut(targetScale = 0.6f),
            ) {
                Pressable(
                    { scope.launch { list.animateScrollToItem(0) } },
                    Modifier.size(36.dp).shadowLg(CircleShape).glass(CircleShape).hairline(CircleShape),
                    shape = CircleShape,
                    color = colors.fg,
                    label = stringResource(R.string.scroll_to_bottom),
                ) { Icon(Lucide.ArrowDown, size = 16.dp) }
            }
        }

        BoxWithConstraints(Modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
            val wide = maxWidth >= 640.dp
            Column(
                Modifier.widthIn(max = 768.dp).fillMaxWidth()
                    .padding(horizontal = if (wide) 16.dp else 8.dp)
                    .windowInsetsPadding(WindowInsets.navigationBars)
                    .padding(bottom = if (wide) 16.dp else 8.dp),
            ) {
                if (chat != null) Above(chat, modelName)
                AnimatedVisibility(startError != null, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
                    T(startError ?: "", Modifier.padding(start = 12.dp, end = 12.dp, bottom = 8.dp), style = Text.sm, color = colors.danger)
                }
                Composer(
                    composer,
                    models = catalog?.models ?: emptyList(),
                    model = model,
                    thinkingLevel = thinkingLevel,
                    thinkingLevels = thinkingLevels,
                    streaming = chat?.isStreaming ?: false,
                    disabled = catalog == null || (chat != null && !chat.loaded),
                    onModelChange = onModelChange,
                    onThinkingChange = onThinkingChange,
                    onSend = onSend,
                    onStop = onStop,
                    attachments = composerExtras.attachments?.let { { it(composer) } },
                    leading = composerExtras.leading?.let { leading -> { leading(composer, model) } },
                    voice = composerExtras.voice?.let { voice -> { voice(composer) } },
                )
            }
        }
    }

    if (chat != null) {
        Toasts(chat.toasts, chat::dismissToast)
        val closed = stringResource(R.string.ui_request_closed)
        chat.uiRequests.firstOrNull()?.let { request ->
            val subagent = (request as? UiRequest.Confirm)?.subagentId?.let { sid -> chat.subagents.firstOrNull { it.id == sid } }
            androidx.compose.runtime.key(request.id) {
                UiDialog(request, subagent) { response ->
                    chat.answer(request, closed) { vm.api.answerUi(chat.id, request.id, response) }
                }
            }
        }
    }
}

/**
 * What the composer gains in later layers (images, voice) without this
 * screen knowing about them; each gets the composer's state.
 */
data class ComposerExtras(
    val attachments: (@Composable (ComposerState) -> Unit)? = null,
    val leading: (@Composable androidx.compose.foundation.layout.RowScope.(ComposerState, dev.kemiri.assistant.data.ModelRef?) -> Unit)? = null,
    val voice: (@Composable androidx.compose.foundation.layout.RowScope.(ComposerState) -> Unit)? = null,
    val onSettings: () -> Unit = {},
    /** The device's position for a message being sent (`DeviceLocation`). */
    val locate: suspend () -> dev.kemiri.assistant.data.Fix? = { null },
)

/**
 * Connected while on screen; tells the server while someone looks at the
 * chat (resumed and focused), repeating every 20 s, so it only notifies
 * when nobody does (`src/lib/chat/attention.ts`).
 */
@Composable
private fun ChatLifecycle(vm: AppViewModel, chat: ChatState) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val focused = LocalWindowInfo.current.isWindowFocused
    var resumed by remember { mutableStateOf(lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) }
    val viewer = remember(chat.id) { UUID.randomUUID().toString().replace("-", "").take(24) }
    DisposableEffect(chat, lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_START -> chat.connect()
                Lifecycle.Event.ON_STOP -> chat.disconnect()
                Lifecycle.Event.ON_RESUME -> resumed = true
                Lifecycle.Event.ON_PAUSE -> resumed = false
                else -> Unit
            }
        }
        lifecycle.addObserver(observer)
        if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) chat.connect()
        onDispose {
            lifecycle.removeObserver(observer)
            // Leaving the chat closes its stream; before, only the app going to the background did.
            chat.disconnect()
        }
    }
    val attending = resumed && focused
    LaunchedEffect(chat.id, attending) {
        if (attending) onAttending(chat.id)
        vm.attend(chat.id, viewer, attending)
        while (attending) {
            delay(20_000)
            vm.attend(chat.id, viewer, true)
        }
    }
    // Leaving the chat stops counting at once, not 50 s later.
    DisposableEffect(chat.id) { onDispose { vm.attend(chat.id, viewer, false) } }
}

/** Hook for clearing a chat's notification when it comes on screen (set by the push layer). */
var onAttending: (String) -> Unit = {}

@Composable
private fun Header(title: String, chat: ChatState?, chrome: Chrome, onNewChat: () -> Unit, actions: @Composable () -> Unit = {}) {
    val colors = AssistantTheme.colors
    val wide = windowWidthDp() >= 640
    Row(
        Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.statusBars).height(56.dp).padding(horizontal = if (wide) 12.dp else 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        chrome.onMenu?.let { onMenu ->
            if (chrome.menuIsSidebar) IconButton(Lucide.PanelLeft, stringResource(R.string.show_sidebar), onMenu, size = 36.dp, iconSize = 18.dp)
            else IconButton(Lucide.Menu, stringResource(R.string.show_chats), onMenu, size = 36.dp, iconSize = 20.dp)
        }
        T(title, Modifier.weight(1f).padding(horizontal = 6.dp), style = textStyle(0.9375f, weight = 600), color = colors.fg, truncate = true)
        chat?.contextUsage?.let { ContextRing(it) }
        AnimatedVisibility(chat != null && !chat.connected && chat.loaded, enter = fadeIn(), exit = fadeOut()) {
            // Out of reach, the chat is the phone's copy; otherwise the stream is coming back.
            val offline = !LocalContext.current.app.offline.reachable
            T(stringResource(if (offline) R.string.offline_short else R.string.reconnecting), Modifier.padding(horizontal = 8.dp), style = Text.xs, color = colors.warning)
        }
        actions()
        if (chrome.showNewChat) IconButton(Lucide.SquarePen, stringResource(R.string.new_chat), onNewChat, size = 36.dp, iconSize = 18.dp)
    }
}

/** A message written offline, faded, with its images from the queue's files, saying it waits for the network. */
@Composable
private fun QueuedMessage(message: SendMessage, queue: ChangeQueue, modifier: Modifier = Modifier) {
    val images by produceState(emptyList<dev.kemiri.assistant.data.ImageContent>(), message.id) {
        value = withContext(Dispatchers.IO) {
            message.images.mapNotNull { image ->
                queue.imageBytes(image)?.let { dev.kemiri.assistant.data.ImageContent(android.util.Base64.encodeToString(it, android.util.Base64.NO_WRAP), image.mimeType) }
            }
        }
    }
    Column(modifier, horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        UserMessage(message.text, images, null, pending = true)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(Lucide.WifiOff, size = 12.dp, tint = AssistantTheme.colors.fgSubtle)
            T(stringResource(R.string.queued_message, timeText(message.madeAt)), style = Text.xs, color = AssistantTheme.colors.fgSubtle)
        }
    }
}

/** The orb spinning fast next to "Working…", "Retrying (2/3)…" or "Compacting context…". */
@Composable
private fun Working(chat: ChatState, modifier: Modifier = Modifier) {
    val colors = AssistantTheme.colors
    val wide = windowWidthDp() >= 640
    Column(modifier) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(if (wide) 16.dp else 12.dp)) {
            Orb(size = 26.dp, active = true)
            val retry = chat.retry
            ShimmerText(
                when {
                    chat.compacting -> stringResource(R.string.compacting)
                    retry != null -> stringResource(R.string.retrying, retry.attempt.toString(), retry.maxAttempts.toString())
                    else -> stringResource(R.string.working)
                },
                Text.sm.copy(fontWeight = FontWeight.Medium),
            )
        }
        chat.retry?.let {
            T(it.errorMessage, Modifier.padding(start = if (wide) 42.dp else 38.dp, top = 8.dp), style = Text.xs, color = colors.fgSubtle)
        }
    }
}

/** The queued steering and follow-ups, and extension widgets and statuses, above the composer. */
@Composable
private fun Above(chat: ChatState, modelName: (String, String) -> String) {
    val colors = AssistantTheme.colors
    val queue = chat.queue
    AnimatedVisibility(queue.steering.isNotEmpty() || queue.followUp.isNotEmpty(), enter = expandVertically(spring(stiffness = 500f)) + fadeIn(), exit = shrinkVertically() + fadeOut()) {
        Column(Modifier.padding(start = 8.dp, end = 8.dp, bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            for (text in queue.steering) QueueLine(stringResource(R.string.steer), colors.accent2, text)
            for (text in queue.followUp) QueueLine(stringResource(R.string.follow_up), colors.accent3, text)
        }
    }
    // The panel replaces the `subagents` widget lines once the server sends structured state.
    val subagents = chat.subagents.toList()
    if (subagents.isNotEmpty()) {
        SubagentsPanel(
            subagents = subagents,
            waiting = waitingSubagents(chat.uiRequests),
            modelName = modelName,
            parentId = chat.id.takeUnless(::isLocal),
            online = LocalContext.current.app.offline.reachable,
            fetch = chat::subagentTranscript,
            cwd = chat.cwd,
            modifier = Modifier.padding(start = 8.dp, end = 8.dp, bottom = 8.dp),
        )
    }
    // An older server still draws the `subagents` status lines; the panel's other widgets always show.
    val otherWidgets = chat.widgets.filterKeys { subagents.isEmpty() || it != "subagents" }
    if (chat.statuses.isNotEmpty() || otherWidgets.isNotEmpty()) {
        Column(Modifier.padding(start = 8.dp, end = 8.dp, bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            for ((_, lines) in otherWidgets) {
                val shape = RoundedCornerShape(12.dp)
                Box(Modifier.fillMaxWidth().background(colors.surface, shape).border(1.dp, colors.border, shape).horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 8.dp)) {
                    T(lines.joinToString("\n"), style = textStyle(0.75f, mono = true), color = colors.fgMuted)
                }
            }
            if (chat.statuses.isNotEmpty()) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    for ((_, text) in chat.statuses) T(text, style = Text.xs, color = colors.fgSubtle)
                }
            }
        }
    }
}

@Composable
private fun QueueLine(label: String, color: androidx.compose.ui.graphics.Color, text: String) {
    val colors = AssistantTheme.colors
    val annotated = androidx.compose.ui.text.buildAnnotatedString {
        pushStyle(androidx.compose.ui.text.SpanStyle(color = color, fontWeight = FontWeight.SemiBold))
        append("$label: ")
        pop()
        append(text)
    }
    androidx.compose.material3.Text(annotated, style = Text.xs, color = colors.fgSubtle, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
}

/** The server could not be reached: what went wrong, a retry, and the server setting. */
@Composable
private fun Offline(error: String, onRetry: () -> Unit, onSettings: () -> Unit) {
    val colors = AssistantTheme.colors
    Column(Modifier.padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Icon(Lucide.WifiOff, size = 32.dp, tint = colors.fgSubtle)
        T(stringResource(R.string.offline_title), style = Text.lg.copy(fontWeight = FontWeight.SemiBold), color = colors.fg)
        T(error, style = Text.sm.copy(textAlign = androidx.compose.ui.text.style.TextAlign.Center), color = colors.fgMuted)
        Spacer(Modifier.height(4.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DialogButton(stringResource(R.string.settings), onClick = onSettings)
            DialogButton(stringResource(R.string.retry), primary = true, onClick = onRetry)
        }
    }
}
