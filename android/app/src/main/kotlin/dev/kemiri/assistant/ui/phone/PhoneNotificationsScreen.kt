package dev.kemiri.assistant.ui.phone

import dev.kemiri.assistant.ui.LocalAssistantName
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.toMutableStateList
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.NotificationList
import dev.kemiri.assistant.offline.notificationList
import dev.kemiri.assistant.data.PhoneDevice
import dev.kemiri.assistant.data.PhoneNotification
import dev.kemiri.assistant.data.Reminder
import dev.kemiri.assistant.data.Schedule
import dev.kemiri.assistant.phone.ListenerState
import dev.kemiri.assistant.phone.PhoneNotifications
import dev.kemiri.assistant.ui.AppViewModel
import dev.kemiri.assistant.ui.chat.Chrome
import dev.kemiri.assistant.ui.chat.PageHeader
import dev.kemiri.assistant.ui.chat.timeText
import dev.kemiri.assistant.ui.components.Chip
import dev.kemiri.assistant.ui.components.IconButton
import dev.kemiri.assistant.ui.components.Orb
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.notes.Filter
import dev.kemiri.assistant.ui.notes.Polling
import dev.kemiri.assistant.ui.notes.sidePadding
import dev.kemiri.assistant.ui.reminders.ReminderSheet
import dev.kemiri.assistant.ui.reminders.ReminderTarget
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.textStyle
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val PAGE = 200
/** How far back [PhoneNotificationsScreen]'s `highlight` looks for its notification. */
private const val MAX_LIMIT = 500

/** Notifications in runs of the same day, in the order given (newest first). */
fun byDay(items: List<PhoneNotification>, zone: ZoneId): List<Pair<LocalDate, List<PhoneNotification>>> {
    val days = mutableListOf<Pair<LocalDate, MutableList<PhoneNotification>>>()
    for (item in items) {
        val day = Instant.ofEpochMilli(item.postedAt).atZone(zone).toLocalDate()
        if (days.lastOrNull()?.first != day) days.add(day to mutableListOf())
        days.last().second.add(item)
    }
    return days
}

/**
 * Neighbours alike shown as one row that opens on a tap (`groups.ts` on
 * the web): from the same app, or, with the list narrowed to one app,
 * from the same conversation. [id] is the oldest's, which stays as newer
 * ones join; [title] the app, or who by conversation.
 */
data class NotificationGroup(val id: Long, val title: String, val items: List<PhoneNotification>)

/** Runs of neighbours from the same app, or [byConversation], in the order given. */
fun groupsOf(items: List<PhoneNotification>, byConversation: Boolean): List<NotificationGroup> {
    fun keyOf(n: PhoneNotification) = if (byConversation) "${n.packageName}\n${n.conversation ?: n.title ?: ""}" else n.packageName
    val runs = mutableListOf<MutableList<PhoneNotification>>()
    for (item in items) {
        val last = runs.lastOrNull()
        if (last != null && keyOf(last.first()) == keyOf(item)) last.add(item) else runs.add(mutableListOf(item))
    }
    return runs.map { run ->
        val first = run.first()
        NotificationGroup(run.last().id, if (byConversation) first.conversation ?: first.title ?: first.app else first.app, run)
    }
}

/** Each notification's suggestion or reminder set, the soonest of [reminders] (soonest first) about it. */
fun remindersOf(reminders: List<Reminder>): Map<Long, Reminder> {
    val map = mutableMapOf<Long, Reminder>()
    for (r in reminders) for (n in r.notifications) map.putIfAbsent(n.id, r)
    return map
}

/** Quiet after so long without a check-in, as the web (`QUIET_MS` in the notifications app). */
const val QUIET_MS = 60 * 60_000L

/**
 * What is wrong with a phone, so the page can say it rather than look
 * complete (`deviceWarning` in the web app): its listener stopped or lost
 * access, or it has not checked in for [QUIET_MS]. Nothing for a phone
 * turned off or too old to check in. [since] is when it started, null for
 * a live state the server has not heard yet.
 */
data class DeviceWarning(val kind: String, val since: Long?)

fun deviceWarning(device: PhoneDevice, now: Long = System.currentTimeMillis()): DeviceWarning? {
    val listener = device.listener
    if (listener == null || listener == "off") return null
    if (listener != "connected") return DeviceWarning(listener, device.listenerSince ?: device.seenAt)
    if (now - device.seenAt > QUIET_MS) return DeviceWarning("quiet", device.seenAt)
    return null
}

/** The list's item keys, in order, as [PhoneNotificationsScreen] lays them out once loaded. */
internal fun keysOf(list: NotificationList, warnings: List<DeviceWarning>, zone: ZoneId): List<String> = buildList {
    warnings.forEachIndexed { i, _ -> add("warning-$i") }
    if (list.apps.isEmpty()) return@buildList
    add("filter")
    if (list.apps.size > 1) add("apps")
    val days = byDay(list.notifications, zone)
    if (days.isEmpty()) add("none")
    for ((day, _) in days) {
        add("day-$day")
        add("list-$day")
    }
}

/** Who it is from: the sender in a group, the other person, or the title (`whoOf` on the web). */
fun whoOf(n: PhoneNotification): String =
    if (n.sender != null && n.conversation != null && n.sender != n.conversation) "${n.sender} · ${n.conversation}"
    else n.sender ?: n.conversation ?: n.title ?: n.app

/**
 * What the phone showed in the last 30 days (`NotificationsView.svelte`):
 * newest first, by day, narrowed by app or by words, which the server
 * searches without diacritics, each with the reminder about it, if any.
 * Says so when Android stopped passing this phone's notifications on, so
 * the list is missing some. [highlight] shows one (a reminder's link).
 */
@OptIn(kotlinx.coroutines.FlowPreview::class)
@Composable
fun PhoneNotificationsScreen(vm: AppViewModel, chrome: Chrome, phone: PhoneNotifications, highlight: Long? = null) {
    val colors = AssistantTheme.colors
    var app by rememberSaveable { mutableStateOf<String?>(null) }
    var limit by rememberSaveable { mutableIntStateOf(PAGE) }
    val query = rememberTextFieldState()
    var text by remember { mutableStateOf("") }
    // Searched on the phone, as the notifications are there; wait for typing to pause all the same.
    LaunchedEffect(Unit) { snapshotFlow { query.text.toString().trim() }.debounce(150).collect { text = it } }
    // The phone's copy, with what came since, while on screen.
    Polling(Unit) {
        vm.offline.pull("notifications")
        vm.offline.pull("reminders")
    }
    val kept = vm.offline.notifications
    val keptReminders = vm.offline.reminders
    val devices = vm.offline.devices
    val list = remember(kept, keptReminders, app, text, limit, devices) {
        kept?.let { notificationList(it, keptReminders.orEmpty(), app, text, limit, devices) }
    }
    val error = vm.offline.error.takeIf { kept == null && vm.offline.loaded }
    val reminders = remindersOf(list?.reminders.orEmpty())
    var editing by remember { mutableStateOf<ReminderTarget?>(null) }
    val expanded = rememberSaveable(saver = listSaver(save = { it.toList() }, restore = { it.toMutableStateList() })) { mutableStateListOf<Long>() }
    fun remind(n: PhoneNotification) {
        editing = reminders[n.id]?.let { ReminderTarget.Edit(it) } ?: ReminderTarget.New(listOf(n))
    }

    val on by phone.settings.phoneNotifications.collectAsState()
    val dropped = on && phone.hasAccess && phone.listener == ListenerState.Disconnected
    val warnings = remember(devices, dropped) {
        val found = devices.mapNotNull { deviceWarning(it) }
        // The live state may not have reached the server yet: show it too.
        if (dropped && found.none { it.kind == "disconnected" }) found + DeviceWarning("disconnected", null) else found
    }

    // A reminder's notification: look back far enough, open its group, scroll to it and flash it.
    val listState = rememberLazyListState()
    var shown by rememberSaveable { mutableStateOf<Long?>(null) }
    var flash by remember { mutableStateOf<Long?>(null) }
    LaunchedEffect(highlight, list, warnings) {
        val id = highlight ?: return@LaunchedEffect
        val current = list ?: return@LaunchedEffect
        if (shown == id) return@LaunchedEffect
        val item = current.notifications.firstOrNull { it.id == id }
        if (item == null) {
            if (current.notifications.size >= limit && limit < MAX_LIMIT) limit = minOf(limit + PAGE, MAX_LIMIT)
            return@LaunchedEffect
        }
        shown = id
        val day = Instant.ofEpochMilli(item.postedAt).atZone(ZoneId.systemDefault()).toLocalDate()
        groupsOf(current.notifications.filter { Instant.ofEpochMilli(it.postedAt).atZone(ZoneId.systemDefault()).toLocalDate() == day }, app != null)
            .firstOrNull { g -> g.items.any { it.id == id } }
            ?.let { if (it.items.size > 1 && it.id !in expanded) expanded.add(it.id) }
        val index = keysOf(current, warnings, ZoneId.systemDefault()).indexOf("list-$day")
        if (index >= 0) listState.animateScrollToItem(index)
        flash = id
        delay(2400)
        flash = null
    }


    val zone = remember { ZoneId.systemDefault() }
    val locale: Locale = LocalConfiguration.current.locales[0]
    val today = LocalDate.now(zone)
    val dayFormat = remember(locale) { DateTimeFormatter.ofPattern("EEEE, d MMMM", locale) }
    val labelToday = stringResource(R.string.today)
    val labelYesterday = stringResource(R.string.yesterday)
    fun label(day: LocalDate) = when (day) {
        today -> labelToday
        today.minusDays(1) -> labelYesterday
        else -> day.format(dayFormat)
    }

    Column(Modifier.fillMaxSize().imePadding()) {
        PageHeader(chrome, stringResource(R.string.phone_notifications))
        val side = sidePadding()
        LazyColumn(
            Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.navigationBars),
            state = listState,
            contentPadding = PaddingValues(start = side, end = side, top = 8.dp, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            for ((i, warning) in warnings.withIndex()) {
                item(key = "warning-$i") { WarningCard(warning, phone) }
            }
            val current = list
            when {
                current == null && error != null -> item { T(error ?: "", style = Text.sm, color = colors.danger) }
                current == null -> item { Box(Modifier.fillMaxWidth().padding(vertical = 48.dp), contentAlignment = Alignment.Center) { Orb(size = 32.dp, active = true) } }
                current.apps.isEmpty() -> item {
                    Column(Modifier.fillMaxWidth().padding(vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Icon(Lucide.Smartphone, size = 32.dp, tint = colors.fgSubtle)
                        T(stringResource(R.string.phone_notifications_empty), style = Text.sm.copy(textAlign = TextAlign.Center), color = colors.fgSubtle)
                        T(stringResource(R.string.phone_notifications_intro, LocalAssistantName.current), style = Text.xs.copy(textAlign = TextAlign.Center), color = colors.fgSubtle)
                    }
                }
                else -> {
                    item(key = "filter") { Filter(query, stringResource(R.string.phone_notifications_filter)) }
                    if (current.apps.size > 1) item(key = "apps") {
                        Apps(listOf(null to stringResource(R.string.phone_notifications_all)) + current.apps.map { it.packageName to it.app }, app) {
                            app = it
                            limit = PAGE
                        }
                    }
                    val days = byDay(current.notifications, zone)
                    if (days.isEmpty()) item(key = "none") {
                        T(
                            stringResource(R.string.phone_notifications_no_match),
                            Modifier.fillMaxWidth().padding(vertical = 32.dp),
                            style = Text.sm.copy(textAlign = TextAlign.Center),
                            color = colors.fgSubtle,
                        )
                    }
                    for ((day, items) in days) {
                        item(key = "day-$day") {
                            T(label(day).uppercase(locale), Modifier.padding(horizontal = 4.dp).padding(top = 8.dp), style = textStyle(0.6875f, weight = 600, letterSpacing = 0.025f), color = colors.fgSubtle)
                        }
                        item(key = "list-$day") {
                            Day(groupsOf(items, byConversation = app != null), app != null, expanded, reminders, flash, ::remind)
                        }
                    }
                    if (current.notifications.size >= limit) item(key = "older") {
                        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                            Box(Modifier.height(36.dp).clip(CircleShape).clickable { limit += PAGE }.padding(horizontal = 16.dp), contentAlignment = Alignment.Center) {
                                T(stringResource(R.string.phone_notifications_older), style = Text.sm.copy(fontWeight = FontWeight.Medium), color = colors.fgMuted)
                            }
                        }
                    }
                }
            }
        }
    }
    ReminderSheet(vm, editing) { changed ->
        editing = null
        if (changed) vm.refreshReminders()
    }
}

/** The web's `.warning` notice for a phone that stopped sending, lost access, or went quiet. */
@Composable
private fun WarningCard(warning: DeviceWarning, phone: PhoneNotifications) {
    val colors = AssistantTheme.colors
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val shape = RoundedCornerShape(12.dp)
    val since = warning.since
    val text = when {
        since == null -> stringResource(R.string.settings_phone_disconnected)
        warning.kind == "no-access" -> stringResource(R.string.phone_notifications_no_access, timeText(since))
        warning.kind == "quiet" -> stringResource(R.string.phone_notifications_quiet, timeText(since))
        else -> stringResource(R.string.phone_notifications_disconnected, timeText(since))
    }
    Row(
        Modifier.fillMaxWidth().clip(shape).background(colors.warning.fade(8f)).border(1.dp, colors.warning.fade(40f), shape)
            .padding(start = 14.dp, end = 8.dp, top = 10.dp, bottom = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Lucide.TriangleAlert, size = 16.dp, tint = colors.warning)
        T(text, Modifier.weight(1f), style = Text.sm, color = colors.fg)
        if (warning.kind == "no-access") {
            Chip({ context.startActivity(phone.accessIntent()) }, color = colors.accent2) { T(stringResource(R.string.settings_phone_allow)) }
        } else {
            Chip({ scope.launch { phone.check() } }, color = colors.accent2) { T(stringResource(R.string.settings_phone_reconnect)) }
        }
    }
}

/** App chips: all, or one app; the chosen one on --surface-2. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Apps(options: List<Pair<String?, String>>, value: String?, onChange: (String?) -> Unit) {
    val colors = AssistantTheme.colors
    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        for ((key, name) in options) {
            val on = key == value
            val bg by animateColorAsState(if (on) colors.surface2 else Color.Transparent, tween(150), label = "app")
            Box(
                Modifier.height(32.dp).clip(CircleShape).background(bg).clickable { onChange(key) }.padding(horizontal = 12.dp),
                contentAlignment = Alignment.Center,
            ) {
                T(name, style = Text.sm.copy(fontWeight = FontWeight.Medium), color = if (on) colors.fg else colors.fgMuted, maxLines = 1)
            }
        }
    }
}

/** A day's notifications in one card, a hairline between rows, neighbours alike in groups. */
@Composable
private fun Day(
    groups: List<NotificationGroup>,
    byConversation: Boolean,
    expanded: MutableList<Long>,
    reminders: Map<Long, Reminder>,
    flash: Long?,
    onRemind: (PhoneNotification) -> Unit,
) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(16.dp)
    Column(Modifier.fillMaxWidth().clip(shape).background(colors.surface.fade(60f)).border(1.dp, colors.border, shape)) {
        groups.forEachIndexed { i, group ->
            if (i > 0) Hairline()
            when {
                group.items.size == 1 -> NotificationRow(group.items[0], inGroup = false, reminders[group.items[0].id], flash == group.items[0].id) { onRemind(group.items[0]) }
                else -> Group(group, byConversation, group.id in expanded, { if (!expanded.remove(group.id)) expanded.add(group.id) }, reminders, flash, onRemind)
            }
        }
    }
}

@Composable
private fun Hairline(modifier: Modifier = Modifier) = Box(modifier.fillMaxWidth().height(1.dp).background(AssistantTheme.colors.border))

/** Shown while a group is closed: its newest. */
private const val PREVIEW = 2

/**
 * Neighbours alike as one row: closed, the app (or who), how many, and the
 * newest two; a tap opens it, and "Show less" closes it again.
 */
@Composable
private fun Group(
    group: NotificationGroup,
    byConversation: Boolean,
    open: Boolean,
    onToggle: () -> Unit,
    reminders: Map<Long, Reminder>,
    flash: Long?,
    onRemind: (PhoneNotification) -> Unit,
) {
    val colors = AssistantTheme.colors
    val count = group.items.size
    val label = stringResource(R.string.phone_notifications_group, count.toString(), group.title)
    val disclosure = stringResource(if (open) R.string.a11y_expanded else R.string.a11y_collapsed)
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().clickable(onClickLabel = label, role = Role.Button, onClick = onToggle)
                .semantics { stateDescription = disclosure }
                .padding(start = 16.dp, end = 12.dp, top = if (open) 10.dp else 12.dp, bottom = if (open) 10.dp else 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            T(group.title, Modifier.weight(1f, fill = false), style = textStyle(0.9375f, weight = 600), color = colors.fg, truncate = true)
            Count(count)
            Box(Modifier.weight(1f))
            if (open) {
                T(stringResource(R.string.phone_notifications_show_less), style = Text.xs.copy(fontWeight = FontWeight.Medium), color = colors.fgSubtle)
                Icon(Lucide.ChevronUp, size = 14.dp, tint = colors.fgSubtle)
            } else {
                T(timeText(group.items[0].postedAt), style = Text.xs.copy(fontFeatureSettings = "tnum"), color = colors.fgSubtle, maxLines = 1)
                Icon(Lucide.ChevronDown, size = 16.dp, tint = colors.fgSubtle)
            }
        }
        AnimatedVisibility(!open, enter = expandVertically(tween(180)) + fadeIn(tween(180)), exit = shrinkVertically(tween(180)) + fadeOut(tween(120))) {
            Column(
                Modifier.fillMaxWidth().clickable(onClickLabel = label, role = Role.Button, onClick = onToggle).padding(start = 16.dp, end = 16.dp, bottom = 12.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                for (n in group.items.take(PREVIEW)) {
                    val who = if (!byConversation) whoOf(n) else n.sender?.takeIf { it != group.title }
                    androidx.compose.material3.Text(
                        buildAnnotatedString {
                            if (who != null) withStyle(SpanStyle(color = colors.fg, fontWeight = FontWeight.Medium)) { append(who); append(" ") }
                            append(n.text ?: n.title ?: "")
                        },
                        style = Text.sm,
                        color = colors.fgMuted,
                        maxLines = 1,
                        overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                    )
                }
                if (count > PREVIEW) T(stringResource(R.string.phone_notifications_group_more, (count - PREVIEW).toString()), style = Text.xs, color = colors.fgSubtle)
            }
        }
        AnimatedVisibility(open, enter = expandVertically(tween(200)) + fadeIn(tween(200)), exit = shrinkVertically(tween(180)) + fadeOut(tween(120))) {
            Column(Modifier.fillMaxWidth()) {
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min).padding(start = 16.dp)) {
                    Box(Modifier.width(2.dp).fillMaxHeight().background(colors.accent2.fade(35f)))
                    Column(Modifier.weight(1f)) {
                        group.items.forEachIndexed { i, n ->
                            if (i > 0) Hairline()
                            NotificationRow(n, inGroup = true, reminders[n.id], flash == n.id) { onRemind(n) }
                        }
                    }
                }
                if (count > 4) {
                    Row(
                        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onToggle).padding(vertical = 10.dp),
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        T(stringResource(R.string.phone_notifications_show_less), style = Text.xs.copy(fontWeight = FontWeight.Medium), color = colors.fgSubtle)
                        Icon(Lucide.ChevronUp, Modifier.padding(start = 4.dp), size = 14.dp, tint = colors.fgSubtle)
                    }
                }
            }
        }
    }
}

/** How many a group holds, in an accent pill. */
@Composable
private fun Count(count: Int) {
    val colors = AssistantTheme.colors
    Box(
        Modifier.height(20.dp).widthIn(min = 20.dp).clip(CircleShape).background(colors.accent2.fade(14f)).padding(horizontal = 6.dp),
        contentAlignment = Alignment.Center,
    ) {
        T(count.toString(), style = textStyle(0.6875f, weight = 600), color = colors.accent2)
    }
}

/**
 * One notification: who, when, what, and a bell to set a reminder from
 * it, or, when it has one, the reminder under it, which a tap opens. In a
 * group the app is left out, as the group says it.
 */
@Composable
private fun NotificationRow(n: PhoneNotification, inGroup: Boolean, reminder: Reminder?, flashing: Boolean, onRemind: () -> Unit) {
    val colors = AssistantTheme.colors
    val flashBg by animateColorAsState(if (flashing) colors.accent2.fade(12f) else Color.Transparent, tween(400), label = "flash")
    val removal = when (n.removal) {
        "opened" -> stringResource(R.string.phone_notifications_opened)
        "dismissed" -> stringResource(R.string.phone_notifications_dismissed)
        "app" -> stringResource(R.string.phone_notifications_withdrawn)
        null -> null
        else -> stringResource(R.string.phone_notifications_gone)
    }
    Column(
        Modifier.fillMaxWidth().background(flashBg).alpha(if (n.removal != null) 0.72f else 1f).padding(start = 16.dp, end = 8.dp, top = 12.dp, bottom = 10.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Row(Modifier.padding(end = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            T(whoOf(n), Modifier.weight(1f), style = textStyle(0.9375f, weight = 500), color = colors.fg, truncate = true)
            T(timeText(n.postedAt), style = Text.xs.copy(fontFeatureSettings = "tnum"), color = colors.fgSubtle, maxLines = 1)
        }
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                n.text?.let { T(it, style = Text.sm, color = colors.fgMuted, maxLines = 4) }
                val meta = listOfNotNull(n.app.takeIf { !inGroup }, removal)
                if (meta.isNotEmpty()) T(meta.joinToString(" · "), style = Text.xs, color = colors.fgSubtle, truncate = true)
                if (reminder != null) ReminderChip(reminder, onRemind)
            }
            // Faint, so a long list reads as notifications first.
            if (reminder == null)
                IconButton(Lucide.BellPlus, stringResource(R.string.phone_notifications_remind), onRemind, Modifier.alpha(0.6f), size = 36.dp, iconSize = 16.dp)
        }
    }
}

/** The reminder about a notification, under it: the assistant's suggestion in the accent, or one set. */
@Composable
private fun ReminderChip(reminder: Reminder, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    val locale = LocalConfiguration.current.locales[0]
    val suggested = reminder.suggested
    val label = if (suggested) stringResource(R.string.phone_notifications_suggested, LocalAssistantName.current, reminder.text)
        else stringResource(R.string.phone_notifications_has_reminder, reminder.text)
    Row(
        Modifier.padding(top = 4.dp).clip(CircleShape).background(if (suggested) colors.accent2.fade(12f) else colors.surface2)
            .clickable(onClickLabel = label, role = Role.Button, onClick = onClick).padding(start = 8.dp, end = 10.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Icon(if (suggested) Lucide.Sparkles else Lucide.AlarmClock, size = 14.dp, tint = if (suggested) colors.accent2 else colors.fgSubtle)
        T(reminder.text, Modifier.weight(1f, fill = false), style = Text.xs.copy(fontWeight = FontWeight.Medium), color = if (suggested) colors.fg else colors.fgMuted, truncate = true)
        T(Schedule.formatRunTime(reminder.at, locale), style = Text.xs, color = colors.fgSubtle, maxLines = 1)
    }
}
