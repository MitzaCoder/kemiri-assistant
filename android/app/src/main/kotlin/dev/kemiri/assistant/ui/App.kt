package dev.kemiri.assistant.ui

import androidx.compose.runtime.compositionLocalOf
import dev.kemiri.assistant.data.DEFAULT_ASSISTANT_NAME
import dev.kemiri.assistant.ui.components.windowWidthDp
import androidx.appcompat.app.AppCompatDelegate
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.lifecycle.compose.LifecycleResumeEffect
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.theme.Text
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.os.LocaleListCompat
import androidx.navigation3.runtime.NavEntry
import androidx.navigation3.ui.NavDisplay
import dev.kemiri.assistant.R
import dev.kemiri.assistant.BuildConfig
import dev.kemiri.assistant.data.DeviceLocation
import dev.kemiri.assistant.data.NoteLinks
import dev.kemiri.assistant.data.SignIn
import dev.kemiri.assistant.ui.auth.PairScreen
import dev.kemiri.assistant.ui.chat.ChatScreen
import dev.kemiri.assistant.ui.chat.Chrome
import dev.kemiri.assistant.ui.chat.ComposerExtras
import dev.kemiri.assistant.ui.chat.Sidebar
import dev.kemiri.assistant.ui.chat.NeedsYouSheet
import dev.kemiri.assistant.ui.chat.SidebarFooter
import dev.kemiri.assistant.ui.chat.SpeechBar
import dev.kemiri.assistant.ui.chat.timeText
import dev.kemiri.assistant.ui.components.Aurora
import dev.kemiri.assistant.ui.components.LocalHazeState
import dev.kemiri.assistant.ui.components.LocalOverlays
import dev.kemiri.assistant.ui.components.OverlayHost
import dev.kemiri.assistant.ui.components.Overlays
import dev.kemiri.assistant.ui.components.glass
import dev.kemiri.assistant.ui.components.shadowLg
import dev.kemiri.assistant.phone.PhoneNotifications
import dev.kemiri.assistant.ui.reminders.RemindersScreen
import dev.kemiri.assistant.ui.artifacts.ArtifactsScreen
import dev.kemiri.assistant.ui.artifacts.ArtifactViewerScreen
import dev.kemiri.assistant.ui.tickets.TicketsScreen
import dev.kemiri.assistant.ui.settings.LicencesScreen
import dev.kemiri.assistant.ui.settings.SettingsScreen
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.WithAssistantTheme
import dev.kemiri.assistant.ui.theme.fade
import dev.chrisbanes.haze.HazeInput
import dev.chrisbanes.haze.blur.HazeBlurStyle
import dev.chrisbanes.haze.blur.HazeColorEffect
import dev.chrisbanes.haze.blur.hazeBlur
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import kotlinx.coroutines.launch

/** The app's current language, "en" or "ro" (the web toggles between them the same way). */
fun currentLocale(): String {
    val tag = AppCompatDelegate.getApplicationLocales()[0]?.language ?: java.util.Locale.getDefault().language
    return if (tag == "ro") "ro" else "en"
}

/** What the layers above the chat add: the tasks and notes pages, push, voice and images. */
data class Features(
    val composer: ComposerExtras = ComposerExtras(),
    val tasks: (@Composable (AppViewModel, Chrome) -> Unit)? = null,
    /** The notes list, or the note at a path. */
    val notes: (@Composable (AppViewModel, Chrome, String?) -> Unit)? = null,
    val bell: (@Composable () -> Unit)? = null,
    val bellError: () -> String? = { null },
    /** This device's position, sent with messages and switched in Settings. */
    val location: DeviceLocation? = null,
    /** Sending this phone's notifications, switched in Settings, and the page listing them (showing one, when given). */
    val phone: PhoneNotifications? = null,
    val phoneNotifications: (@Composable (AppViewModel, Chrome, Long?) -> Unit)? = null,
    /** Push to this phone, switched in Settings as with the chat list's bell. */
    val push: dev.kemiri.assistant.push.Push? = null,
)

/**
 * The chat layout (`routes/(chat)/+layout.svelte`): the aurora behind
 * everything, the chat list in a drawer on phones or beside the chat from
 * 1024 dp, and screens that slide over each other. Without a session it is
 * the pairing screen instead (`AUTH.md`): nothing is answered without one.
 * A pairing link shows it too, over everything, until the link is exchanged
 * or let go.
 */
@Composable
fun App(vm: AppViewModel, features: Features = Features()) {
    WithAssistantTheme {
        val session by vm.session.state.collectAsState()
        // Pairing state is Compose state already; a link being exchanged covers the app.
        val pairing = vm.pairing
        if (session == SignIn.In && pairing == PairingState.Idle) SignedIn(vm, features) else PairScreen(vm, session, pairing)
    }
}

internal fun isolationWarning(status: String?) = when (status) {
    "missing" -> R.string.tool_isolation_missing
    "old" -> R.string.tool_isolation_old
    "blocked" -> R.string.tool_isolation_blocked
    "unsupported" -> R.string.tool_isolation_unsupported
    "unavailable" -> R.string.tool_isolation_unavailable
    "off" -> R.string.tool_isolation_off
    else -> null
}

internal val LocalAssistantName = compositionLocalOf { DEFAULT_ASSISTANT_NAME }

@Composable
private fun SignedIn(vm: AppViewModel, features: Features) {
    val haze = rememberHazeState()
    val overlays = remember { Overlays() }
    // Links to `/notes/…` (a note a chat or a note names) open the note in the app.
    val browser = LocalUriHandler.current
    val links = remember(browser, vm) {
        object : UriHandler {
            override fun openUri(uri: String) {
                NoteLinks.pathOf(uri)?.let(vm::openNote) ?: browser.openUri(uri)
            }
        }
    }
    CompositionLocalProvider(LocalAssistantName provides vm.assistantName, LocalHazeState provides haze, LocalOverlays provides overlays, LocalUriHandler provides links) {
        Box(Modifier.fillMaxSize().background(AssistantTheme.colors.bg)) {
            Aurora(Modifier.fillMaxSize().hazeSource(haze, zIndex = 0f))
            LifecycleResumeEffect(vm) {
                vm.toolIsolation()
                onPauseOrDispose { }
            }
            Column(Modifier.fillMaxSize()) {
                isolationWarning(vm.isolation)?.let { warning ->
                    T(
                        stringResource(warning),
                        Modifier.fillMaxWidth().background(AssistantTheme.colors.bgElev).statusBarsPadding().padding(12.dp),
                        style = Text.xs, color = AssistantTheme.colors.warning,
                    )
                }
                Box(Modifier.weight(1f)) { Layout(vm, features) }
            }
            // A reply read aloud can be paused or stopped from every screen.
            SpeechBar(
                (vm.backStack.lastOrNull() as? Route.Chat)?.id,
                { vm.navigate(Route.Chat(it)) },
                Modifier.align(Alignment.TopCenter),
            )
            NeedsYouSheet(vm, vm.needsYouOpen) { vm.needsYouOpen = false }
            OverlayHost(overlays)
        }
    }
}

@Composable
private fun Layout(vm: AppViewModel, features: Features) {
    val colors = AssistantTheme.colors
    val haze = LocalHazeState.current!!
    val scope = rememberCoroutineScope()
    val drawer = rememberDrawerState(DrawerValue.Closed)
    // Debug-only: how often the drawer's offset moves (a page's scroll feeding it) and
    // how often its target flips (an open/close that should not be happening).
    if (BuildConfig.DEBUG) {
        LaunchedEffect(drawer) { snapshotFlow { drawer.currentOffset }.collect { ArtifactDebug.count("drawer.offset") } }
        LaunchedEffect(drawer) { snapshotFlow { drawer.targetValue }.collect { ArtifactDebug.count("drawer.target") } }
    }
    var collapsed by rememberSaveable { mutableStateOf(false) }
    val top = vm.backStack.lastOrNull()
    val wide = windowWidthDp() >= 1024

    // Close the drawer after navigating (e.g. picking a chat on a phone).
    LaunchedEffect(Unit) { snapshotFlow { vm.backStack.toList() }.collect { drawer.close() } }

    val composerExtras = features.composer.copy(onSettings = { vm.navigate(Route.Settings()) })
    val chatFilter by vm.settings.chatFilter.collectAsState()
    val sidebar: @Composable (Modifier, (() -> Unit)?) -> Unit = { modifier, onCollapse ->
        Sidebar(
            sessions = vm.sessions,
            activeId = (top as? Route.Chat)?.id,
            tasksActive = top == Route.Tasks,
            notesActive = top == Route.Notes || top is Route.Note,
            phoneActive = top is Route.PhoneNotifications,
            remindersActive = top is Route.Reminders,
            remindersBadge = vm.remindersToReview,
            onNewChat = { vm.navigate(Route.Home); scope.launch { drawer.close() } },
            onTasks = if (features.tasks != null) ({ vm.navigate(Route.Tasks) }) else null,
            onNotes = if (features.notes != null) ({ vm.navigate(Route.Notes) }) else null,
            onPhone = if (features.phoneNotifications != null) ({ vm.navigate(Route.PhoneNotifications()) }) else null,
            onReminders = { vm.navigate(Route.Reminders()) },
            ticketsActive = top is Route.Tickets,
            onTickets = { vm.navigate(Route.Tickets()) },
            artifactsActive = top is Route.Artifacts || top is Route.Artifact,
            onArtifacts = { vm.navigate(Route.Artifacts) },
            onChat = { vm.navigate(Route.Chat(it)) },
            onDeleteChat = vm::deleteChat,
            filter = chatFilter,
            onFilter = { scope.launch { vm.settings.setChatFilter(it) } },
            search = vm.offline::search,
            needsYou = vm.offline.needsYou.size,
            onNeedsYou = { vm.needsYouOpen = true; scope.launch { drawer.close() } },
            footer = SidebarFooter(
                locale = currentLocale(),
                onLocale = {
                    val next = if (currentLocale() == "ro") "en" else "ro"
                    AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags(next))
                },
                onSettings = { vm.navigate(Route.Settings()) },
                settingsActive = top is Route.Settings,
                bell = features.bell,
                error = vm.deleteError?.let { stringResource(R.string.chat_delete_failed, it) } ?: features.bellError(),
                status = if (vm.offline.reachable) null else vm.offline.syncedAt?.let { stringResource(R.string.offline_banner, timeText(it)) }
                    ?: stringResource(R.string.offline_banner_never),
            ),
            modifier = modifier,
            onCollapse = onCollapse,
        )
    }

    val chrome = when {
        !wide -> Chrome(onMenu = { scope.launch { drawer.open() }; vm.refreshSessions() }, menuIsSidebar = false, showNewChat = true)
        collapsed -> Chrome(onMenu = { collapsed = false }, menuIsSidebar = true, showNewChat = true)
        else -> Chrome(onMenu = null, menuIsSidebar = true, showNewChat = false)
    }
    val screens: @Composable (Modifier) -> Unit = { modifier ->
        Screens(vm, chrome, composerExtras, features, modifier.hazeSource(haze, zIndex = 1f))
    }

    if (wide) {
        Row(Modifier.fillMaxSize()) {
            AnimatedVisibility(
                !collapsed,
                enter = slideInHorizontally(tween(200)) { -it } + androidx.compose.animation.expandHorizontally(tween(200)),
                exit = slideOutHorizontally(tween(200)) { -it } + androidx.compose.animation.shrinkHorizontally(tween(200)),
            ) {
                // `bg-(--surface)/50 backdrop-blur-xl`, with a hairline on the right.
                val style = remember(colors) { HazeBlurStyle { blurRadius(24.dp); colorEffects(listOf(HazeColorEffect.tint(colors.surface.fade(50f)))) } }
                sidebar(
                    Modifier.width(288.dp).fillMaxHeight().hazeBlur(HazeInput.Sources(haze), style)
                        .drawBehind { drawRect(colors.border, Offset(size.width - density, 0f), androidx.compose.ui.geometry.Size(density, size.height)) },
                    { collapsed = true },
                )
            }
            screens(Modifier.weight(1f))
        }
    } else {
        val width = minOf(320f, windowWidthDp() * 0.85f).dp
        ModalNavigationDrawer(
            modifier = Modifier,
            drawerState = drawer,
            // The artifact viewer hosts a WebView in an `AndroidView`; a scroll it
            // handles also reaches the drawer's drag (Compose does not honor the
            // WebView's `requestDisallowInterceptTouchEvent`), which jitters the
            // whole page and can open the drawer. No swipe-to-open on that screen;
            // the menu button opens it, and a swipe still closes it when open.
            gesturesEnabled = drawerGesturesEnabled(top is Route.Artifact, drawer.isOpen),
            scrimColor = Color.Black.copy(alpha = 0.4f),
            drawerContent = {
                sidebar(
                    Modifier.width(width).fillMaxHeight().shadowLg(RectangleShape).glass()
                        .drawBehind { drawRect(colors.border, Offset(size.width - density, 0f), androidx.compose.ui.geometry.Size(density, size.height)) },
                    null,
                )
            },
        ) {
            // The chat drifts a little with the drawer, for depth.
            val drawerWidth = with(androidx.compose.ui.platform.LocalDensity.current) { width.toPx() }
            screens(
                Modifier.graphicsLayer {
                    // The offset is NaN until the drawer is measured; one NaN frame in a layer's
                    // transform breaks hit testing inside it for good.
                    val offset = drawer.currentOffset.takeUnless { it.isNaN() } ?: -drawerWidth
                    translationX = ((offset + drawerWidth) / drawerWidth).coerceIn(0f, 1f) * 24.dp.toPx()
                },
            )
        }
    }
}

/**
 * Whether the phone drawer's swipe gesture is on. It is off on a screen whose
 * WebView handles its own scroll (the artifact viewer), where Compose lets the
 * same gesture reach the drawer as well; the menu button opens it, and a swipe
 * still closes it once it is open.
 */
internal fun drawerGesturesEnabled(onArtifactViewer: Boolean, drawerOpen: Boolean): Boolean =
    drawerOpen || !onArtifactViewer

@Composable
private fun Screens(vm: AppViewModel, chrome: Chrome, extras: ComposerExtras, features: Features, modifier: Modifier) {
    val spring = spring<androidx.compose.ui.unit.IntOffset>(dampingRatio = 0.9f, stiffness = Spring.StiffnessMediumLow)
    NavDisplay(
        backStack = vm.backStack,
        modifier = modifier.fillMaxSize(),
        onBack = { vm.back() },
        transitionSpec = {
            (slideInHorizontally(spring) { it / 4 } + fadeIn(tween(220))) togetherWith
                (slideOutHorizontally(spring) { -it / 10 } + fadeOut(tween(160)))
        },
        popTransitionSpec = {
            (slideInHorizontally(spring) { -it / 10 } + fadeIn(tween(220))) togetherWith
                (slideOutHorizontally(spring) { it / 4 } + fadeOut(tween(160)))
        },
        predictivePopTransitionSpec = {
            fadeIn(tween(220)) togetherWith
                (scaleOut(targetScale = 0.9f, transformOrigin = TransformOrigin(0.5f, 0.5f)) + fadeOut())
        },
        entryProvider = { route ->
            NavEntry(route) {
                when (route) {
                    Route.Home -> ChatScreen(vm, null, chrome, extras)
                    is Route.Chat -> ChatScreen(vm, route.id, chrome, extras)
                    Route.Tasks -> features.tasks?.invoke(vm, chrome)
                    Route.Notes -> features.notes?.invoke(vm, chrome, null)
                    is Route.Note -> features.notes?.invoke(vm, chrome, route.path)
                    is Route.PhoneNotifications -> features.phoneNotifications?.invoke(vm, chrome, route.highlight)
                    is Route.Reminders -> RemindersScreen(vm, chrome, route.highlight)
                    is Route.Tickets -> TicketsScreen(vm, chrome, route.open)
                    Route.Artifacts -> ArtifactsScreen(vm, chrome)
                    is Route.Artifact -> ArtifactViewerScreen(vm, chrome, route.id, route.fromChat)
                    is Route.Settings -> SettingsScreen(vm, chrome, route.section, features)
                    Route.Licences -> LicencesScreen(chrome)
                }
            }
        },
    )
}
