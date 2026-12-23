package dev.kemiri.assistant.ui.settings

import dev.kemiri.assistant.ui.validName
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import dev.kemiri.assistant.data.SkillAccount
import dev.kemiri.assistant.ui.LocalAssistantName
import android.Manifest
import android.content.Intent
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.os.LocaleListCompat
import android.net.Uri
import android.provider.Settings
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import dev.kemiri.assistant.BuildConfig
import dev.kemiri.assistant.R
import dev.kemiri.assistant.app
import dev.kemiri.assistant.offline.Offline
import dev.kemiri.assistant.ui.chat.timeText
import dev.kemiri.assistant.data.DeviceLocation
import dev.kemiri.assistant.data.ModelRef
import dev.kemiri.assistant.data.ServerSettings
import dev.kemiri.assistant.data.SignedInDevice
import dev.kemiri.assistant.data.ThinkingLevel
import dev.kemiri.assistant.phone.ListenerState
import dev.kemiri.assistant.phone.PhoneNotifications
import dev.kemiri.assistant.push.Push
import dev.kemiri.assistant.push.PushState
import dev.kemiri.assistant.ui.AppViewModel
import dev.kemiri.assistant.ui.Features
import dev.kemiri.assistant.ui.Route
import dev.kemiri.assistant.ui.SettingsSection
import dev.kemiri.assistant.ui.currentLocale
import dev.kemiri.assistant.ui.chat.Chrome
import dev.kemiri.assistant.ui.chat.EffortPicker
import dev.kemiri.assistant.ui.chat.ModelPicker
import dev.kemiri.assistant.ui.chat.PageHeader
import dev.kemiri.assistant.ui.components.Chip
import dev.kemiri.assistant.ui.components.Orb
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.windowWidthDp
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.textStyle
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The settings page (`SettingsView.svelte`), in tabs as the web's: General
 * (the language), Models (of chats and the other parts, `Models.kt`),
 * Check-ins, and This device (notifications, location, sending the phone's
 * notifications, and the server).
 */
@Composable
fun SettingsScreen(vm: AppViewModel, chrome: Chrome, section: SettingsSection, features: Features) {
    val colors = AssistantTheme.colors
    val scope = rememberCoroutineScope()
    var tab by rememberSaveable(section) { mutableStateOf(section) }
    var saved by remember { mutableStateOf(false) }
    var savedJob by remember { mutableStateOf<Job?>(null) }
    val onSaved: () -> Unit = {
        savedJob?.cancel()
        saved = true
        savedJob = scope.launch {
            delay(2000)
            saved = false
        }
    }

    Column(Modifier.fillMaxSize().imePadding()) {
        PageHeader(chrome, stringResource(R.string.settings)) {
            AnimatedVisibility(saved, enter = fadeIn(tween(150)), exit = fadeOut(tween(150))) {
                Row(Modifier.padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Icon(Lucide.Check, size = 14.dp, tint = colors.accent2)
                    T(stringResource(R.string.settings_saved), style = Text.xs, color = colors.fgSubtle)
                }
            }
        }
        val width = windowWidthDp()
        val side = ((width - 768) / 2).coerceAtLeast(0f).dp + if (width >= 640) 24.dp else 16.dp
        Tabs(tab, Modifier.padding(start = side, end = side, bottom = 8.dp)) { tab = it }
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).windowInsetsPadding(WindowInsets.navigationBars)
                .padding(start = side, end = side, top = 8.dp, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            when (tab) {
                SettingsSection.General -> GeneralSection(vm, onSaved)
                SettingsSection.Models -> ModelsSection(vm, onSaved)
                SettingsSection.Reminders -> RemindersSection(vm, onSaved) { tab = SettingsSection.Models }
                SettingsSection.Checkins -> CheckinsSection(vm, onSaved)
                SettingsSection.Device -> {
                    AccountSection(vm)
                    features.push?.let { NotificationsSection(it) }
                    features.location?.let { LocationSection(it, first = features.push == null) }
                    features.phone?.let { PhoneSection(it) }
                    OfflineSection(vm.offline)
                    Heading(stringResource(R.string.server), Modifier.padding(top = 24.dp))
                    Card { ServerRow(vm) }
                }
            }
        }
    }
}

/**
 * The web's tab bar: the sections in a rounded track, the current one
 * raised. Their names do not all fit a phone, so there the others show
 * their icon only.
 */
@Composable
private fun Tabs(current: SettingsSection, modifier: Modifier = Modifier, onSelect: (SettingsSection) -> Unit) {
    val colors = AssistantTheme.colors
    val track = RoundedCornerShape(16.dp)
    val tabs = listOf(
        Triple(SettingsSection.General, Lucide.SlidersHorizontal, R.string.settings_tab_general),
        Triple(SettingsSection.Models, Lucide.Cpu, R.string.settings_tab_models),
        Triple(SettingsSection.Reminders, Lucide.AlarmClock, R.string.settings_tab_reminders),
        Triple(SettingsSection.Checkins, Lucide.MessageCircleHeart, R.string.settings_tab_checkins),
        Triple(SettingsSection.Device, Lucide.MonitorSmartphone, R.string.settings_tab_device),
    )
    Row(
        modifier.fillMaxWidth().clip(track).background(colors.surface.fade(60f)).border(1.dp, colors.border, track).padding(4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        val narrow = windowWidthDp() < 640
        for ((section, icon, label) in tabs) {
            val on = section == current
            val named = on || !narrow
            val name = stringResource(label)
            val shape = RoundedCornerShape(12.dp)
            val bg by animateColorAsState(if (on) colors.bg else Color.Transparent, tween(150), label = "tab")
            Row(
                (if (named) Modifier.weight(1f) else Modifier.width(48.dp)).height(36.dp).clip(shape).background(bg)
                    .then(if (on) Modifier.border(1.dp, colors.border, shape) else Modifier)
                    .selectable(on, role = Role.Tab) { onSelect(section) }
                    .semantics { contentDescription = name }
                    .padding(horizontal = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
            ) {
                Icon(icon, size = 16.dp, tint = if (on) colors.accent2 else colors.fgMuted)
                if (named) T(name, style = textStyle(0.8125f, weight = 500), color = if (on) colors.fg else colors.fgMuted, truncate = true)
            }
        }
    }
}

/** The app's language, and what it is: its version and the third-party notices. */
@Composable
private fun GeneralSection(vm: AppViewModel, onSaved: () -> Unit) {
    val colors = AssistantTheme.colors
    val name = vm.editingName ?: LocalAssistantName.current
    val label = stringResource(R.string.settings_assistant_name)
    val needsYou = stringResource(R.string.needs_you_toast)
    var confirming by remember(vm.isolation) { mutableStateOf(false) }
    val disabled = vm.isolation == "off"
    val detail = when {
        confirming -> R.string.tool_isolation_confirm
        disabled -> R.string.tool_isolation_off
        vm.isolation == "on" -> R.string.tool_isolation_on
        vm.isolation == "unavailable" -> R.string.tool_isolation_unavailable
        else -> R.string.tool_isolation_error
    }
    Heading(stringResource(R.string.tool_isolation_title))
    Card {
        T(if (vm.isolation == null) "…" else stringResource(detail), Modifier.padding(12.dp), style = Text.xs, color = colors.fgMuted)
        if (vm.isolation != null && vm.isolation != "error" && !vm.changingIsolation) {
            Row(Modifier.padding(horizontal = 12.dp).padding(bottom = 12.dp)) {
                if (confirming) Chip({ confirming = false }) { T(stringResource(R.string.cancel)) }
                Chip({
                    if (disabled || confirming) {
                        confirming = false
                        vm.toolIsolation(disabled)
                    } else confirming = true
                }, color = if (confirming) colors.danger else colors.accent2) {
                    T(stringResource(if (disabled) R.string.tool_isolation_enable else R.string.tool_isolation_disable))
                }
            }
        }
    }
    SkillAccounts(vm, onSaved)
    Heading(stringResource(R.string.settings_assistant), Modifier.padding(top = 24.dp))
    Card {
        SettingRow(label, stringResource(R.string.settings_assistant_hint)) {
            BasicTextField(
                value = name,
                onValueChange = { vm.editName(it, needsYou, onSaved) },
                modifier = Modifier.width(132.dp).semantics { contentDescription = label }
                    .border(1.dp, colors.border, RoundedCornerShape(10.dp)).padding(10.dp),
                singleLine = true,
                textStyle = Text.base.copy(color = colors.fg),
                cursorBrush = SolidColor(colors.accent2),
            )
        }
    }
    val problem = if (name.isNotEmpty() && !validName(name)) stringResource(R.string.settings_assistant_invalid)
        else vm.nameError?.let { stringResource(R.string.settings_save_failed, it) }
    if (problem != null) T(problem, Modifier.padding(4.dp), style = Text.xs, color = colors.danger)
    Heading(stringResource(R.string.language), Modifier.padding(top = 24.dp))
    Card {
        SettingRow(stringResource(R.string.language), stringResource(R.string.settings_language_hint)) {
            val locale = currentLocale()
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                for ((tag, name) in listOf("en" to "English", "ro" to "Română")) {
                    Choice(name, locale == tag) { AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags(tag)) }
                }
            }
        }
    }
    Heading(stringResource(R.string.settings_about), Modifier.padding(top = 24.dp))
    Card {
        SettingRow(stringResource(R.string.app_name), BuildConfig.VERSION_NAME) {}
        Divider()
        SettingRow(stringResource(R.string.settings_licences), stringResource(R.string.settings_licences_hint)) {
            Chip({ vm.navigate(Route.Licences) }, color = colors.accent2) { T(stringResource(R.string.settings_open)) }
        }
    }
}

/**
 * The owner's session on this phone and the other devices signed in as the
 * owner, with revoke (the web's "Signed-in devices", `DeviceSettings.svelte`
 * and `GET`/`DELETE /api/devices`). Signing this device out ends it on the
 * server too, and the app shows its sign-in screen.
 */
@Composable
private fun AccountSection(vm: AppViewModel) {
    val colors = AssistantTheme.colors
    val app = LocalContext.current.app
    val scope = rememberCoroutineScope()
    val account by vm.session.account.collectAsState()
    var devices by remember { mutableStateOf<List<SignedInDevice>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }

    suspend fun load() {
        runCatching { vm.api.devices() }
            .onSuccess { devices = it; error = null }
            .onFailure { error = it.message ?: it.javaClass.simpleName }
    }

    LaunchedEffect(Unit) { load() }

    Heading(stringResource(R.string.auth_devices))
    Hint(stringResource(R.string.auth_devices_hint))
    Card {
        val list = devices
        when {
            // Still asking the server: no rows rather than a row saying nothing.
            list == null -> Unit
            list.isEmpty() -> SettingRow(stringResource(R.string.auth_devices_none), null) {}
            else -> for (device in list) {
                SettingRow(
                    deviceName(device.userAgent) ?: stringResource(R.string.auth_device_unknown),
                    if (device.current) stringResource(R.string.auth_device_current)
                    else stringResource(R.string.auth_device_last_used, timeText(device.updatedAt)),
                ) {
                    if (!device.current) {
                        Chip(onClick = {
                            busy = device.id
                            error = null
                            scope.launch {
                                val failed = runCatching { vm.api.revokeDevice(device.id) }.exceptionOrNull()
                                busy = null
                                if (failed != null) error = failed.message ?: failed.javaClass.simpleName else load()
                            }
                        }, enabled = busy == null, color = colors.danger) {
                            T(stringResource(R.string.auth_device_revoke))
                        }
                    }
                }
                Divider()
            }
        }
        SettingRow(stringResource(R.string.auth_sign_out), account) {
            Chip(onClick = {
                busy = "sign-out"
                error = null
                scope.launch {
                    // Even unanswered (offline, or the session already gone) this device
                    // forgets the session: the sign-in screen is the only way on. The
                    // server stops pushing and nudging this phone, and registers it
                    // again at the next sign-in (AUTH.md). A failure here is not the
                    // user's to fix.
                    app.push.signedOut()
                    app.offline.unregisterNudges()
                    runCatching { vm.api.signOut() }
                    vm.session.end()
                    busy = null
                }
            }, enabled = busy == null, color = colors.danger) {
                T(stringResource(R.string.auth_sign_out))
            }
        }
    }
    error?.let { Footnote(stringResource(R.string.auth_device_revoke_failed, it)) }
}

/** A short name for a user agent, as the web's `deviceName` (`#lib/auth/device-name`). */
internal fun deviceName(userAgent: String?): String? = when {
    userAgent == null -> null
    Regex("iPhone").containsMatchIn(userAgent) -> "iPhone"
    Regex("iPad").containsMatchIn(userAgent) -> "iPad"
    Regex("Android").containsMatchIn(userAgent) -> "Android"
    Regex("Windows").containsMatchIn(userAgent) -> "Windows"
    Regex("Macintosh|Mac OS X").containsMatchIn(userAgent) -> "Mac"
    Regex("CrOS").containsMatchIn(userAgent) -> "ChromeOS"
    Regex("Linux").containsMatchIn(userAgent) -> "Linux"
    else -> null
}

/** Push to this phone, as the chat list's bell: on, off, or blocked in Android's settings. */
@Composable
private fun NotificationsSection(push: Push) {
    val colors = AssistantTheme.colors
    val context = LocalContext.current
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { push.enable(it) }
    Heading(stringResource(R.string.settings_notifications))
    Hint(stringResource(R.string.settings_notifications_hint, LocalAssistantName.current))
    Card {
        val status = when (push.state) {
            PushState.On -> R.string.settings_notifications_on
            PushState.Off -> R.string.settings_notifications_off
            PushState.Blocked -> R.string.settings_notifications_blocked_app
            PushState.Unsupported -> R.string.settings_notifications_unsupported_app
        }
        SettingRow(stringResource(R.string.settings_notifications_use), stringResource(status)) {
            if (push.state == PushState.Blocked) {
                Chip({
                    context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
                }, color = colors.accent2) { T(stringResource(R.string.settings_location_open)) }
            }
            Switch(push.state == PushState.On, stringResource(R.string.settings_notifications_use), enabled = !push.busy && push.state != PushState.Unsupported && push.state != PushState.Blocked) {
                when {
                    push.state == PushState.On -> push.disable()
                    Build.VERSION.SDK_INT >= 33 -> permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                    else -> push.enable(true)
                }
            }
        }
    }
    push.error?.let { T(it, Modifier.padding(horizontal = 4.dp).padding(top = 4.dp), style = Text.sm, color = colors.danger) }
}

/** What the phone keeps to work offline: how much, when it last synced, and a sync now. */
@Composable
private fun OfflineSection(offline: Offline) {
    val colors = AssistantTheme.colors
    val scope = rememberCoroutineScope()
    var size by remember { mutableStateOf<Long?>(null) }
    LaunchedEffect(offline.syncedAt, offline.kept) { size = offline.size() }
    Heading(stringResource(R.string.settings_offline), Modifier.padding(top = 24.dp))
    Hint(stringResource(R.string.settings_offline_hint))
    Card {
        val synced = offline.syncedAt
        val detail = when {
            offline.syncing -> stringResource(R.string.settings_offline_syncing)
            synced == null -> stringResource(R.string.settings_offline_never)
            else -> stringResource(R.string.settings_offline_state, android.text.format.Formatter.formatShortFileSize(LocalContext.current, size ?: 0), timeText(synced))
        }
        SettingRow(stringResource(R.string.settings_offline), detail) {
            Chip({ scope.launch { offline.sync() } }, enabled = !offline.syncing, color = colors.accent2) {
                T(stringResource(R.string.settings_offline_sync))
            }
        }
    }
    offline.error?.let { if (!offline.syncing) T(stringResource(R.string.settings_offline_failed, it), Modifier.padding(horizontal = 4.dp).padding(top = 4.dp), style = Text.sm, color = colors.danger) }
}

@Composable
internal fun Heading(text: String, modifier: Modifier = Modifier) {
    T(text.uppercase(), modifier.padding(horizontal = 4.dp), style = textStyle(0.6875f, weight = 600, letterSpacing = 0.025f), color = AssistantTheme.colors.fgSubtle)
}

/** A line under a heading, saying what the section is for. */
@Composable
internal fun Hint(text: String) =
    T(text, Modifier.padding(horizontal = 4.dp).padding(bottom = 4.dp), style = Text.sm, color = AssistantTheme.colors.fgMuted)

/** A small note under a card. */
@Composable
internal fun Footnote(text: String) =
    T(text, Modifier.padding(horizontal = 4.dp).padding(top = 4.dp), style = Text.xs, color = AssistantTheme.colors.fgSubtle)

/** The hairline between a card's rows. */
@Composable
internal fun Divider() = Box(Modifier.fillMaxWidth().height(1.dp).background(AssistantTheme.colors.border))

/** The web's `.choice`: one of a few options, outlined, tinted when picked. */
@Composable
internal fun Choice(label: String, on: Boolean, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(10.dp)
    val border by animateColorAsState(if (on) colors.accent2 else colors.border, tween(150), label = "choice")
    Box(
        Modifier.height(32.dp).clip(shape).background(if (on) colors.accent2.fade(12f) else Color.Transparent)
            .border(1.dp, border, shape).selectable(on, role = Role.RadioButton, onClick = onClick).padding(horizontal = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        T(label, style = textStyle(0.8125f, weight = 500), color = if (on) colors.fg else colors.fgMuted)
    }
}

/** `rounded-2xl border bg-(--surface)/60`, as the task cards. */
@Composable
internal fun Card(content: @Composable ColumnScope.() -> Unit) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(16.dp)
    Column(Modifier.fillMaxWidth().clip(shape).background(colors.surface.fade(60f)).border(1.dp, colors.border, shape), content = content)
}

/** A setting's name and a line about it, with its control on the right. */
@Composable
internal fun SettingRow(title: String, detail: String?, mono: Boolean = false, control: @Composable RowScope.() -> Unit) {
    val colors = AssistantTheme.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = 60.dp).padding(start = 16.dp, end = 12.dp, top = 10.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f)) {
            T(title, style = Text.sm.copy(fontWeight = FontWeight.Medium), color = colors.fg)
            if (detail != null) {
                if (mono) T(detail, style = textStyle(0.6875f, mono = true), color = colors.fgSubtle, truncate = true)
                else T(detail, style = Text.xs, color = colors.fgSubtle)
            }
        }
        control()
    }
}

@Composable
private fun LocationSection(location: DeviceLocation, first: Boolean = false) {
    val colors = AssistantTheme.colors
    val context = LocalContext.current
    val state = location.state
    Heading(stringResource(R.string.settings_location), if (first) Modifier else Modifier.padding(top = 24.dp))
    T(stringResource(R.string.settings_location_hint, LocalAssistantName.current), Modifier.padding(horizontal = 4.dp).padding(bottom = 4.dp), style = Text.sm, color = colors.fgMuted)
    Card {
        val status = when (state) {
            DeviceLocation.State.On -> R.string.settings_location_on
            DeviceLocation.State.Off -> R.string.settings_location_off
            DeviceLocation.State.Ask -> R.string.settings_location_ask
            DeviceLocation.State.Blocked -> R.string.settings_location_blocked_app
            DeviceLocation.State.Unsupported -> R.string.settings_location_unsupported
        }
        SettingRow(stringResource(R.string.settings_location_use), stringResource(status, LocalAssistantName.current)) {
            when (state) {
                DeviceLocation.State.Ask -> Chip(location::enable, color = colors.accent2) { T(stringResource(R.string.settings_location_allow)) }
                DeviceLocation.State.Blocked -> Chip({
                    context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)))
                }, color = colors.accent2) { T(stringResource(R.string.settings_location_open)) }
                else -> {}
            }
            val on = state == DeviceLocation.State.On || state == DeviceLocation.State.Ask
            Switch(on, stringResource(R.string.settings_location_use), enabled = state != DeviceLocation.State.Unsupported) {
                if (on) location.disable() else location.enable()
            }
        }
    }
    T(stringResource(R.string.settings_location_kept), Modifier.padding(horizontal = 4.dp).padding(top = 4.dp), style = Text.xs, color = colors.fgSubtle)
}

/** Sending this phone's notifications: the switch, and Android's notification access it needs. */
@Composable
private fun PhoneSection(phone: PhoneNotifications) {
    val colors = AssistantTheme.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val on by phone.settings.phoneNotifications.collectAsState()
    // The user gives access in Android's settings and comes back here.
    LifecycleResumeEffect(Unit) {
        phone.refreshAccess()
        onPauseOrDispose {}
    }
    Heading(stringResource(R.string.phone_notifications), Modifier.padding(top = 24.dp))
    T(stringResource(R.string.settings_phone_hint, LocalAssistantName.current), Modifier.padding(horizontal = 4.dp).padding(bottom = 4.dp), style = Text.sm, color = colors.fgMuted)
    Card {
        val disconnected = on && phone.hasAccess && phone.listener == ListenerState.Disconnected
        val status = when {
            on && !phone.hasAccess -> stringResource(R.string.settings_phone_no_access)
            disconnected -> stringResource(R.string.settings_phone_disconnected)
            on && phone.error != null -> stringResource(R.string.settings_phone_failed, phone.error ?: "")
            on && phone.pending > 0 -> pluralStringResource(R.plurals.settings_phone_pending, phone.pending, phone.pending)
            on && phone.listener == ListenerState.Connecting -> stringResource(R.string.settings_phone_connecting)
            on -> stringResource(R.string.settings_phone_on)
            else -> stringResource(R.string.settings_phone_off)
        }
        SettingRow(stringResource(R.string.settings_phone_use), status) {
            if (on && !phone.hasAccess) {
                Chip({ context.startActivity(phone.accessIntent()) }, color = colors.accent2) { T(stringResource(R.string.settings_phone_allow)) }
            }
            if (disconnected) {
                Chip({ scope.launch { phone.check() } }, color = colors.accent2) { T(stringResource(R.string.settings_phone_reconnect)) }
            }
            Switch(on, stringResource(R.string.settings_phone_use)) {
                scope.launch {
                    phone.setEnabled(!on)
                    if (!on && !phone.hasAccess) context.startActivity(phone.accessIntent())
                }
            }
        }
    }
    T(stringResource(R.string.settings_phone_restricted), Modifier.padding(horizontal = 4.dp).padding(top = 4.dp), style = Text.xs, color = colors.fgSubtle)
}

/** The web's `.switch`: a pill with a sliding knob. */
@Composable
internal fun Switch(checked: Boolean, label: String, enabled: Boolean = true, onToggle: () -> Unit) {
    val colors = AssistantTheme.colors
    val track by animateColorAsState(if (checked) colors.accent2 else colors.fg.fade(16f), tween(200), label = "track")
    val knob by animateDpAsState(if (checked) 16.dp else 0.dp, tween(200), label = "knob")
    Box(
        Modifier.size(40.dp, 24.dp).clip(CircleShape).background(track).alpha(if (enabled) 1f else 0.5f)
            .toggleable(checked, enabled = enabled, role = Role.Switch) { onToggle() }
            .semantics { contentDescription = label }
            .padding(3.dp),
    ) {
        Box(Modifier.offset { IntOffset(knob.roundToPx(), 0) }.size(18.dp).shadow(1.dp, CircleShape).background(Color.White, CircleShape))
    }
}

/**
 * The server this phone is paired with (`AUTH.md`): its name, and the route
 * calls go to now. Pairing happens with a link — the QR code the server's
 * settings show, or one pasted from `bun run pair` — so there is no address
 * to type here: a link sets it, and the server's description keeps the routes
 * up to date.
 */
@Composable
private fun ServerRow(vm: AppViewModel) {
    val colors = AssistantTheme.colors
    val paired by vm.settings.activeServer.collectAsState()
    val route = vm.api.server
    Column {
        SettingRow(
            paired?.name?.takeIf { it.isNotBlank() } ?: stringResource(R.string.auth_pair_none),
            route.toString().trimEnd('/'),
        ) {}
        Divider()
        T(
            stringResource(if (paired == null) R.string.server_unpaired else R.string.server_hint),
            Modifier.padding(16.dp),
            style = Text.xs,
            color = colors.fgSubtle,
        )
    }
}

@Composable
private fun SkillAccounts(vm: AppViewModel, onSaved: () -> Unit) {
    val colors = AssistantTheme.colors
    val scope = rememberCoroutineScope()
    var accounts by remember { mutableStateOf(emptyList<SkillAccount>()) }
    var failed by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(vm) {
        runCatching { vm.api.skillAccounts() }.onSuccess { accounts = it }.onFailure { failed = true }
    }
    Heading(stringResource(R.string.skill_accounts), Modifier.padding(top = 24.dp))
    Card {
        accounts.forEachIndexed { index, account ->
            // Deliberately not saveable or queued with offline settings.
            var email by remember(account.id) { mutableStateOf("") }
            var secret by remember(account.id) { mutableStateOf("") }
            fun save(remove: Boolean) {
                if (busy) return
                busy = true
                failed = false
                scope.launch {
                    try {
                        accounts = vm.api.skillAccounts(account.id, email.takeIf { account.email }, secret.takeUnless { remove })
                        email = ""
                        secret = ""
                        onSaved()
                    } catch (_: Exception) {
                        failed = true
                    } finally {
                        busy = false
                    }
                }
            }
            if (index != 0) Divider()
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    T(account.label)
                    T(stringResource(if (account.saved) R.string.settings_saved else R.string.skill_missing), Modifier.weight(1f), style = Text.xs, color = colors.fgMuted)
                    if (account.saved) Chip({ save(true) }, color = colors.danger) { T(stringResource(R.string.skill_remove)) }
                }
                if (account.email) AccountField(stringResource(R.string.skill_email), email, false, busy, Modifier.fillMaxWidth()) { email = it }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    AccountField(stringResource(if (account.email) R.string.skill_password else R.string.skill_key), secret, true, busy, Modifier.weight(1f)) { secret = it }
                    val ready = !busy && secret.isNotBlank() && (!account.email || email.isNotBlank())
                    Chip({ if (ready) save(false) }, color = if (ready) colors.accent2 else colors.fgMuted) {
                        T(stringResource(if (account.saved) R.string.skill_replace else R.string.skill_save))
                    }
                }
            }
        }
    }
    T(stringResource(R.string.skill_hint), Modifier.padding(6.dp), style = Text.xs, color = colors.fgMuted)
    if (failed) T(stringResource(R.string.skill_failed), style = Text.xs, color = colors.danger)
}

@Composable
private fun AccountField(label: String, value: String, masked: Boolean, busy: Boolean, modifier: Modifier, change: (String) -> Unit) {
    val colors = AssistantTheme.colors
    BasicTextField(
        value = value, onValueChange = change, singleLine = true, enabled = !busy,
        modifier = modifier.semantics { contentDescription = label }.border(1.dp, colors.border, RoundedCornerShape(10.dp)).padding(10.dp),
        textStyle = Text.base.copy(color = colors.fg), cursorBrush = SolidColor(colors.accent2),
        keyboardOptions = KeyboardOptions(keyboardType = if (masked) KeyboardType.Password else KeyboardType.Email),
        visualTransformation = if (masked) PasswordVisualTransformation() else VisualTransformation.None,
        decorationBox = { input -> Box { if (value.isEmpty()) T(label, color = colors.fgMuted); input() } },
    )
}
