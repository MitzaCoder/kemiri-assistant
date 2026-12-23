package dev.kemiri.assistant.ui.reminders

import dev.kemiri.assistant.ui.LocalAssistantName
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.toMutableStateList
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.Reminder
import dev.kemiri.assistant.data.ReminderList
import dev.kemiri.assistant.data.Reminders
import dev.kemiri.assistant.data.Schedule
import dev.kemiri.assistant.offline.ReminderAction
import dev.kemiri.assistant.offline.orThrow
import dev.kemiri.assistant.offline.reminderList
import dev.kemiri.assistant.ui.AppViewModel
import dev.kemiri.assistant.ui.chat.Chrome
import dev.kemiri.assistant.ui.chat.MenuRow
import dev.kemiri.assistant.ui.chat.PageHeader
import dev.kemiri.assistant.ui.chat.SectionLabel
import dev.kemiri.assistant.ui.components.Chip
import dev.kemiri.assistant.ui.components.IconButton
import dev.kemiri.assistant.ui.components.Menu
import dev.kemiri.assistant.ui.components.Orb
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.shadowLg
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.icons.LucideIcon
import dev.kemiri.assistant.ui.notes.Filter
import dev.kemiri.assistant.ui.notes.Polling
import dev.kemiri.assistant.ui.notes.sidePadding
import dev.kemiri.assistant.ui.phone.whoOf
import dev.kemiri.assistant.ui.tasks.ConfirmDialog
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.textStyle
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Locale

private const val HISTORY_PAGE = 30
/** Suggestions shown before "Show more". */
private const val PREVIEW = 3

private val HOUR = DateTimeFormatter.ofPattern("HH:mm")

/** A time's hour in [Schedule.TIME_ZONE]: its day heads it. */
private fun hourOf(ms: Long) = HOUR.format(Instant.ofEpochMilli(ms).atZone(Schedule.zone))

/** What the list shows, in order, each with the key the list keeps it by. */
internal sealed interface Entry {
    val key: String

    data object Search : Entry { override val key = "search" }
    data object Refresh : Entry { override val key = "refresh" }
    data class ReviewHeader(val count: Int, val open: Boolean) : Entry { override val key = "review" }
    data class Suggestions(val reminders: List<Reminder>) : Entry { override val key = "suggestions" }
    data class MoreSuggestions(val hidden: Int, val open: Boolean) : Entry { override val key = "more-suggestions" }
    data class UpcomingHeader(val count: Int, val open: Boolean) : Entry { override val key = "upcoming" }
    data class Day(val day: Reminders.Day<Reminder>, val history: Boolean) : Entry {
        override val key = "day-${if (history) "history" else "upcoming"}-${day.day}"
    }
    data object NothingScheduled : Entry { override val key = "nothing-scheduled" }
    data object NoMatch : Entry { override val key = "no-match" }
    data class HistoryHeader(val count: Int, val open: Boolean) : Entry { override val key = "history" }
    data object More : Entry { override val key = "more" }

    /** Holds the reminder, so a push's `?id=` can scroll to it. */
    fun holds(id: Long) = when (this) {
        is Suggestions -> reminders.any { it.id == id }
        is Day -> day.items.any { it.id == id }
        else -> false
    }
}

/**
 * Whether a section shows its rows: while searching every section with
 * hits opens (without touching what was saved), otherwise what the user
 * saved last is kept.
 */
internal fun sectionOpen(searching: Boolean, saved: Boolean, hasHits: Boolean): Boolean =
    if (searching) hasHits else saved

/**
 * The list's items, in order, from the page's state: the search box, an
 * inline refresh failure, the three collapsible sections with their
 * counts, the days they group into, and the empty states.
 */
internal fun reminderEntries(
    list: ReminderList,
    searching: Boolean,
    suggestionsOpen: Boolean,
    upcomingOpen: Boolean,
    historyOpen: Boolean,
    allSuggestions: Boolean,
    now: Long,
    refreshFailed: Boolean,
): List<Entry> = buildList {
    add(Entry.Search)
    if (refreshFailed) add(Entry.Refresh)
    if (list.suggested.isNotEmpty()) {
        val open = sectionOpen(searching, suggestionsOpen, hasHits = true)
        add(Entry.ReviewHeader(list.suggested.size, open))
        if (open) {
            val all = allSuggestions || searching
            add(Entry.Suggestions(if (all) list.suggested else list.suggested.take(PREVIEW)))
            if (list.suggested.size > PREVIEW && !searching) add(Entry.MoreSuggestions(list.suggested.size - PREVIEW, allSuggestions))
        }
    }
    // Nothing scheduled: shown whenever there is nothing to come and the page is not searching; while searching, only with hits.
    if (list.upcoming.isNotEmpty() || !searching) {
        val open = sectionOpen(searching, upcomingOpen, list.upcoming.isNotEmpty())
        add(Entry.UpcomingHeader(list.upcoming.size, open))
        if (open) {
            if (list.upcoming.isEmpty()) add(Entry.NothingScheduled)
            else Reminders.byDay(list.upcoming, now) { it.at }.forEach { add(Entry.Day(it, history = false)) }
        }
    }
    if (list.historyCount > 0) {
        val open = sectionOpen(searching, historyOpen, hasHits = true)
        add(Entry.HistoryHeader(list.historyCount, open))
        if (open) {
            Reminders.byDayOf(list.history, now) { it.closedAt ?: it.at }
                .forEach { add(Entry.Day(it, history = true)) }
            if (list.history.size < list.historyCount) add(Entry.More)
        }
    }
    if (searching && list.suggested.isEmpty() && list.upcoming.isEmpty() && list.historyCount == 0) add(Entry.NoMatch)
}

/**
 * Every reminder (`RemindersView.svelte`): what the assistant suggests from
 * notifications, to review; what is set, by day, swiped right to mark
 * done; and the history, folded away, grouped by the day it closed. Rows
 * open onto their details. A round button adds one; [highlight] shows one
 * (a reminder's push).
 */
@OptIn(kotlinx.coroutines.FlowPreview::class)
@Composable
fun RemindersScreen(vm: AppViewModel, chrome: Chrome, highlight: Long?) {
    val colors = AssistantTheme.colors
    val scope = rememberCoroutineScope()
    val query = rememberTextFieldState()
    var text by remember { mutableStateOf("") }
    // Searched on the phone, as the list is there; wait for typing to pause all the same.
    LaunchedEffect(Unit) { snapshotFlow { query.text.toString().trim() }.debounce(150).collect { text = it } }
    var historyLimit by rememberSaveable { mutableIntStateOf(HISTORY_PAGE) }
    var allSuggestions by rememberSaveable { mutableStateOf(false) }
    var refreshFailed by remember { mutableStateOf(false) }
    // Which sections are open, kept on this device across visits and restarts.
    val suggestionsOpen by vm.settings.remindersSuggestionsOpen.collectAsState()
    val upcomingOpen by vm.settings.remindersUpcomingOpen.collectAsState()
    val historyOpen by vm.settings.remindersHistoryOpen.collectAsState()
    // Which rows are open, only while the app runs.
    val openRows = rememberSaveable(saver = listSaver(save = { it.toList() }, restore = { it.toMutableStateList() })) { mutableStateListOf<Long>() }
    // The phone's copy, got again while on screen if it changed on the server.
    Polling(Unit) { refreshFailed = !vm.offline.pull("reminders") }
    val kept = vm.offline.reminders
    val list = remember(kept, text, historyLimit) { kept?.let { reminderList(it, text, historyLimit) } }
    val error = vm.offline.error.takeIf { kept == null && vm.offline.loaded }
    var editing by remember { mutableStateOf<ReminderTarget?>(null) }
    var busy by remember { mutableStateOf<Long?>(null) }
    val errors = remember { mutableStateMapOf<Long, String>() }

    /** Runs an action on [r], then gets the list again, which the drawer counts too. */
    fun act(r: Reminder, block: suspend () -> Unit) {
        busy = r.id
        errors.remove(r.id)
        scope.launch {
            runCatching { block() }
                .onSuccess { vm.offline.pull("reminders") }
                .onFailure { errors[r.id] = it.message ?: it.javaClass.simpleName }
            busy = null
        }
    }

    val needsYou = stringResource(R.string.needs_you_toast)
    val actions = RowActions(
        busy = { busy == it.id },
        error = { errors[it.id] },
        pending = { it.id in vm.offline.pendingReminders },
        edit = { editing = ReminderTarget.Edit(it) },
        setAt = { r, at -> act(r) { vm.offline.remind(r, ReminderAction.Set, at = at).orThrow(needsYou) } },
        accept = { r -> act(r) { vm.offline.remind(r, ReminderAction.Set).orThrow(needsYou) } },
        done = { r -> act(r) { vm.offline.remind(r, ReminderAction.Done).orThrow(needsYou) } },
        cancel = { r -> act(r) { vm.offline.remind(r, ReminderAction.Cancel).orThrow(needsYou) } },
        remove = { r -> act(r) { vm.offline.remind(r, ReminderAction.Delete).orThrow(needsYou) } },
        open = { openOrigin(vm, it) },
    )

    val now = remember(list) { System.currentTimeMillis() }
    val searching = text.isNotEmpty()
    val current = list
    val entries = remember(current, searching, suggestionsOpen, upcomingOpen, historyOpen, allSuggestions, now, refreshFailed) {
        if (current == null) emptyList()
        else reminderEntries(current, searching, suggestionsOpen, upcomingOpen, historyOpen, allSuggestions, now, refreshFailed)
    }
    val empty = current != null && !searching && current.suggested.isEmpty() && current.upcoming.isEmpty() && current.historyCount == 0

    // A push's reminder: open its section and row, then scroll to it, focus it and flash it.
    val listState = rememberLazyListState()
    val focusRequester = remember { FocusRequester() }
    var shown by rememberSaveable { mutableStateOf<Long?>(null) }
    var flash by remember { mutableStateOf<Long?>(null) }
    LaunchedEffect(highlight, entries) {
        val id = highlight ?: return@LaunchedEffect
        if (shown == id || current == null) return@LaunchedEffect
        if (current.history.any { it.id == id } && !historyOpen) {
            scope.launch { vm.settings.setRemindersHistoryOpen(true) }
            return@LaunchedEffect
        }
        if (current.suggested.any { it.id == id } && !suggestionsOpen) {
            scope.launch { vm.settings.setRemindersSuggestionsOpen(true) }
            return@LaunchedEffect
        }
        if (current.upcoming.any { it.id == id } && !upcomingOpen) {
            scope.launch { vm.settings.setRemindersUpcomingOpen(true) }
            return@LaunchedEffect
        }
        if (current.suggested.indexOfFirst { it.id == id } >= PREVIEW && !allSuggestions) {
            allSuggestions = true
            return@LaunchedEffect
        }
        if (!openRows.contains(id)) openRows.add(id)
        val index = entries.indexOfFirst { it.holds(id) }
        if (index < 0) return@LaunchedEffect
        shown = id
        listState.animateScrollToItem(index)
        runCatching { focusRequester.requestFocus() }
        flash = id
        delay(2400)
        flash = null
    }

    val rowState = RowState(
        open = { it in openRows },
        toggle = { if (!openRows.remove(it)) openRows.add(it) },
        focusId = highlight,
        focusRequester = focusRequester,
    )

    Box(Modifier.fillMaxSize().imePadding()) {
        Column(Modifier.fillMaxSize()) {
            PageHeader(chrome, stringResource(R.string.reminders))
            val side = sidePadding()
            when {
                current == null && error != null ->
                    T(stringResource(R.string.reminders_failed, error ?: ""), Modifier.padding(horizontal = side, vertical = 8.dp), style = Text.sm, color = colors.danger)
                current == null ->
                    Box(Modifier.fillMaxWidth().padding(vertical = 48.dp), contentAlignment = Alignment.Center) { Orb(size = 32.dp, active = true) }
                empty -> Empty()
                else -> LazyColumn(
                    Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.navigationBars),
                    state = listState,
                    // Room at the bottom for the round button.
                    contentPadding = PaddingValues(start = side, end = side, top = 8.dp, bottom = 96.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    items(entries, key = { it.key }) { entry ->
                        when (entry) {
                            Entry.Search -> Filter(query, stringResource(R.string.reminders_search))
                            Entry.Refresh -> RefreshFailed { scope.launch { refreshFailed = !vm.offline.pull("reminders") } }
                            is Entry.ReviewHeader -> Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                SectionHeader(
                                    stringResource(R.string.reminders_review),
                                    entry.count,
                                    entry.open,
                                    enabled = !searching,
                                    toggleLabel = stringResource(R.string.reminders_review_toggle),
                                    icon = Lucide.Sparkles,
                                ) { scope.launch { vm.settings.setRemindersSuggestionsOpen(!suggestionsOpen) } }
                                T(stringResource(R.string.reminders_review_hint, LocalAssistantName.current), Modifier.padding(horizontal = 4.dp), style = Text.xs, color = colors.fgSubtle)
                            }
                            is Entry.Suggestions -> SuggestionsCard(entry.reminders, now, flash, actions, rowState)
                            is Entry.MoreSuggestions -> Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                                Chip({ allSuggestions = !allSuggestions }) {
                                    T(if (entry.open) stringResource(R.string.reminders_show_fewer) else stringResource(R.string.reminders_show_more, entry.hidden.toString()))
                                    Icon(if (entry.open) Lucide.ChevronUp else Lucide.ChevronDown, size = 14.dp)
                                }
                            }
                            is Entry.UpcomingHeader -> SectionHeader(
                                stringResource(R.string.reminders_upcoming),
                                entry.count,
                                entry.open,
                                enabled = !searching,
                                toggleLabel = stringResource(R.string.reminders_upcoming_toggle),
                            ) { scope.launch { vm.settings.setRemindersUpcomingOpen(!upcomingOpen) } }
                            is Entry.Day -> DayCard(entry.day, now, flash, actions, rowState, history = entry.history)
                            Entry.NothingScheduled -> T(
                                stringResource(R.string.reminders_upcoming_empty),
                                Modifier.padding(horizontal = 4.dp),
                                style = Text.sm,
                                color = colors.fgSubtle,
                            )
                            Entry.NoMatch -> T(
                                stringResource(R.string.reminders_no_match),
                                Modifier.fillMaxWidth().padding(vertical = 32.dp),
                                style = Text.sm.copy(textAlign = TextAlign.Center),
                                color = colors.fgSubtle,
                            )
                            is Entry.HistoryHeader -> SectionHeader(
                                stringResource(R.string.reminders_history),
                                entry.count,
                                entry.open,
                                enabled = !searching,
                                toggleLabel = stringResource(R.string.reminders_history_toggle),
                                muted = true,
                            ) { scope.launch { vm.settings.setRemindersHistoryOpen(!historyOpen) } }
                            Entry.More -> Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                                Chip({ historyLimit += HISTORY_PAGE }) { T(stringResource(R.string.reminders_more)) }
                            }
                        }
                    }
                }
            }
        }
        NewButton(Modifier.align(Alignment.BottomEnd).windowInsetsPadding(WindowInsets.navigationBars).padding(20.dp)) {
            editing = ReminderTarget.New()
        }
    }
    ReminderSheet(vm, editing) { changed ->
        editing = null
        if (changed) vm.refreshReminders()
    }
}

/** Which rows are open, and which one a push asked to focus. */
private class RowState(
    val open: (Long) -> Boolean,
    val toggle: (Long) -> Unit,
    val focusId: Long?,
    val focusRequester: FocusRequester,
) {
    /** Attaches the focus target to the highlighted row, once it is composed. */
    fun modifier(id: Long): Modifier =
        if (id == focusId) Modifier.focusRequester(focusRequester).focusable() else Modifier
}

/** What a row can do; each reloads the list when done. */
private class RowActions(
    val busy: (Reminder) -> Boolean,
    val error: (Reminder) -> String?,
    /** Changed offline: waits for the network to reach the server. */
    val pending: (Reminder) -> Boolean,
    val edit: (Reminder) -> Unit,
    val setAt: (Reminder, Long) -> Unit,
    val accept: (Reminder) -> Unit,
    val done: (Reminder) -> Unit,
    val cancel: (Reminder) -> Unit,
    val remove: (Reminder) -> Unit,
    val open: (Origin) -> Unit,
)

/** Under a reminder changed offline: the server has not heard of it yet. */
@Composable
private fun Waiting() {
    val colors = AssistantTheme.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        Icon(Lucide.WifiOff, size = 12.dp, tint = colors.fgSubtle)
        T(stringResource(R.string.change_waiting), style = Text.xs, color = colors.fgSubtle)
    }
}

@Composable
private fun Heading(text: String, count: Int?, modifier: Modifier = Modifier, icon: LucideIcon? = null, muted: Boolean = false) {
    val colors = AssistantTheme.colors
    Row(modifier.padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        if (icon != null) Icon(icon, size = 14.dp, tint = colors.fgSubtle)
        T(text.uppercase(LocalConfiguration.current.locales[0]), style = textStyle(0.6875f, weight = 600, letterSpacing = 0.025f), color = colors.fgSubtle)
        if (count != null) Count(count, muted)
    }
}

@Composable
private fun Count(count: Int, muted: Boolean = false) {
    val colors = AssistantTheme.colors
    Box(
        Modifier.height(20.dp).widthIn(min = 20.dp).clip(CircleShape).background(if (muted) colors.surface2 else colors.accent2.fade(14f)).padding(horizontal = 6.dp),
        contentAlignment = Alignment.Center,
    ) {
        T(count.toString(), style = textStyle(0.6875f, weight = 600).copy(fontFeatureSettings = "tnum"), color = if (muted) colors.fgMuted else colors.accent2)
    }
}

/** A section's heading, its count, and a chevron that opens and closes it. */
@Composable
private fun SectionHeader(
    text: String,
    count: Int,
    open: Boolean,
    enabled: Boolean,
    toggleLabel: String,
    icon: LucideIcon? = null,
    muted: Boolean = false,
    onClick: () -> Unit,
) {
    val colors = AssistantTheme.colors
    val turn by animateFloatAsState(if (open) 180f else 0f, tween(180), label = "chevron")
    val disclosure = stringResource(if (open) R.string.a11y_expanded else R.string.a11y_collapsed)
    Row(
        Modifier.fillMaxWidth().padding(top = 8.dp).clip(RoundedCornerShape(8.dp))
            .clickable(enabled = enabled, onClickLabel = toggleLabel, role = Role.Button, onClick = onClick)
            .semantics { stateDescription = disclosure }
            .padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Heading(text, count, icon = icon, muted = muted)
        Icon(Lucide.ChevronDown, Modifier.rotate(turn), size = 14.dp, tint = colors.fgSubtle)
    }
}

/** A row's disclosure: a chevron that says whether the details are open. */
@Composable
private fun ExpandButton(open: Boolean, label: String, onClick: () -> Unit) {
    val turn by animateFloatAsState(if (open) 180f else 0f, tween(180), label = "chevron")
    val disclosure = stringResource(if (open) R.string.a11y_expanded else R.string.a11y_collapsed)
    IconButton(
        Lucide.ChevronDown,
        label,
        onClick,
        Modifier.rotate(turn).semantics { stateDescription = disclosure },
        size = 32.dp,
        iconSize = 16.dp,
    )
}

/** A card of rows with hairlines between, outlined in the accent while [flashing]. */
@Composable
private fun Card(flashing: Boolean = false, content: @Composable () -> Unit) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(16.dp)
    val border by animateColorAsState(if (flashing) colors.accent2 else colors.border, tween(400), label = "card")
    Column(Modifier.fillMaxWidth().clip(shape).background(colors.surface.fade(60f)).border(if (flashing) 2.dp else 1.dp, border, shape)) { content() }
}

@Composable
private fun Hairline() = Box(Modifier.fillMaxWidth().height(1.dp).background(AssistantTheme.colors.border))

/** Nothing at all yet: what reminders are and where they come from. */
@Composable
private fun Empty() {
    val colors = AssistantTheme.colors
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 64.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(48.dp).clip(CircleShape).background(colors.accent2.fade(14f)), contentAlignment = Alignment.Center) {
            Icon(Lucide.AlarmClock, size = 24.dp, tint = colors.accent2)
        }
        T(stringResource(R.string.reminders_empty_title), style = Text.base.copy(fontWeight = FontWeight.Medium), color = colors.fg)
        T(stringResource(R.string.reminders_empty, LocalAssistantName.current), style = Text.sm.copy(textAlign = TextAlign.Center), color = colors.fgSubtle)
    }
}

/** The round "New reminder" button in the corner, in the accent gradient. */
@Composable
private fun NewButton(modifier: Modifier, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    Row(
        modifier.shadowLg(CircleShape).height(52.dp).clip(CircleShape).background(colors.grad())
            .clickable(role = Role.Button, onClick = onClick).padding(start = 18.dp, end = 22.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(Lucide.Plus, size = 20.dp, tint = Color.White)
        T(stringResource(R.string.reminder_new), style = Text.sm.copy(fontWeight = FontWeight.SemiBold), color = Color.White)
    }
}

/** A small inline notice that the last refresh failed, with a way to try again. */
@Composable
private fun RefreshFailed(onRetry: () -> Unit) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier.fillMaxWidth().clip(shape).background(colors.warning.fade(8f)).border(1.dp, colors.warning.fade(40f), shape)
            .padding(start = 14.dp, end = 8.dp, top = 8.dp, bottom = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Lucide.TriangleAlert, size = 16.dp, tint = colors.warning)
        T(stringResource(R.string.reminders_refresh_failed), Modifier.weight(1f), style = Text.sm, color = colors.fg)
        Chip({ onRetry() }, color = colors.accent2) { T(stringResource(R.string.retry)) }
    }
}

/** A short pill for where a row came from, or its suspect mark. */
@Composable
private fun Pill(icon: LucideIcon, text: String, tint: Color) {
    val colors = AssistantTheme.colors
    Row(
        Modifier.clip(CircleShape).background(colors.surface2).padding(horizontal = 8.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Icon(icon, size = 11.dp, tint = tint)
        T(text, style = textStyle(0.6875f, weight = 500), color = colors.fgMuted, maxLines = 1)
    }
}

/** Where a row came from, short: the app or chat it is about, or the user. */
@Composable
private fun OriginChip(r: Reminder) {
    val colors = AssistantTheme.colors
    val newest = r.notifications.lastOrNull()
    val more = r.notifications.size - 1
    val (icon, label) = when {
        newest != null -> {
            val who = whoOf(newest.asNotification())
            val app = if (who == newest.app) newest.app else "${newest.app} · $who"
            (if (r.by == "triage") Lucide.Sparkles else Lucide.Smartphone) to (app + if (more > 0) " +$more" else "")
        }
        r.chat != null -> Lucide.MessageSquare to (r.chat.title ?: stringResource(R.string.reminder_origin_chat))
        else -> Lucide.UserRound to stringResource(R.string.reminder_origin_you)
    }
    Pill(icon, label, if (newest != null) colors.accent2 else colors.fgSubtle)
}

@Composable
private fun SuspectChip() = Pill(Lucide.TriangleAlert, stringResource(R.string.reminder_suspect_short, LocalAssistantName.current), AssistantTheme.colors.warning)

/** A reminder's status as a row shows it. */
@Composable
private fun statusLabel(r: Reminder): String = stringResource(
    when (r.status) {
        "suggested" -> R.string.reminders_review
        "set" -> R.string.reminders_upcoming
        "fired" -> R.string.reminder_status_fired
        "done" -> R.string.reminder_status_done
        "dismissed" -> R.string.reminder_status_dismissed
        else -> R.string.reminder_status_cancelled
    },
)

/** What a row opens onto: every source, the origin link, the suspect note, the due time and when it was made. */
@Composable
private fun ReminderDetails(r: Reminder, actions: RowActions, history: Boolean) {
    val colors = AssistantTheme.colors
    val locale = LocalConfiguration.current.locales[0]
    Column(Modifier.padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (r.notifications.isNotEmpty()) Sources(r.notifications.reversed().map { it.asNotification() }, maxLines = Int.MAX_VALUE)
        ReminderOrigin(r, onOpen = actions.open)
        if (r.suspect) Suspect()
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (history) T(stringResource(R.string.reminder_due, Schedule.formatRunTime(r.at, locale)), style = Text.xs, color = colors.fgSubtle)
            T(stringResource(R.string.reminder_created, Schedule.formatRunTime(r.createdAt, locale)), style = Text.xs, color = colors.fgSubtle)
            if (r.editedAt != r.createdAt) T(stringResource(R.string.reminder_edited, Schedule.formatRunTime(r.editedAt, locale)), style = Text.xs, color = colors.fgSubtle)
        }
    }
}

/** The suggestions, in one card tinted with the accent, a hairline between them. */
@Composable
private fun SuggestionsCard(reminders: List<Reminder>, now: Long, flash: Long?, actions: RowActions, state: RowState) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(16.dp)
    val flashing = reminders.any { it.id == flash }
    val border by animateColorAsState(if (flashing) colors.accent2 else colors.accent2.fade(30f), tween(400), label = "suggestions")
    Column(
        Modifier.fillMaxWidth().clip(shape).background(colors.surface.fade(92f)).background(colors.accent2.fade(5f))
            .border(if (flashing) 2.dp else 1.dp, border, shape),
    ) {
        reminders.forEachIndexed { i, r ->
            if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(colors.accent2.fade(18f)))
            SuggestionRow(r, now, state, actions)
        }
    }
}

/**
 * A suggestion: what (a tap edits it), when, its status and where from; the
 * chevron opens its sources and origin. Accepting it, or, once its time has
 * passed, picking another; the X dismisses it.
 */
@Composable
private fun SuggestionRow(r: Reminder, now: Long, state: RowState, actions: RowActions) {
    val colors = AssistantTheme.colors
    val locale = LocalConfiguration.current.locales[0]
    val past = r.at <= now
    val busy = actions.busy(r)
    val open = state.open(r.id)
    Row(
        Modifier.fillMaxWidth().alpha(if (busy) 0.6f else 1f).then(state.modifier(r.id))
            .padding(start = 16.dp, end = 4.dp, top = 12.dp, bottom = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Column(Modifier.weight(1f).padding(top = 2.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                T(
                    r.text,
                    Modifier.weight(1f).clip(RoundedCornerShape(6.dp)).clickable(enabled = !busy, role = Role.Button) { actions.edit(r) },
                    style = textStyle(0.9375f, weight = 500),
                    color = colors.fg,
                )
                ExpandButton(open, stringResource(R.string.reminder_details, r.text)) { state.toggle(r.id) }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Lucide.Clock, size = 12.dp, tint = if (past) colors.warning else colors.fgSubtle)
                T(
                    Schedule.formatRunTime(r.at, locale),
                    style = Text.xs.copy(textDecoration = if (past) TextDecoration.LineThrough else null),
                    color = if (past) colors.warning else colors.fgSubtle,
                    maxLines = 1,
                )
                T(statusLabel(r), style = Text.xs.copy(fontWeight = FontWeight.SemiBold), color = colors.fgSubtle)
            }
            if (open) {
                ReminderDetails(r, actions, history = false)
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    OriginChip(r)
                    if (r.suspect) SuspectChip()
                }
            }
            actions.error(r)?.let { T(it, style = Text.xs, color = colors.danger) }
            if (actions.pending(r)) Waiting()
        }
        if (past)
            IconButton(Lucide.CalendarClock, stringResource(R.string.reminder_pick_time), { actions.edit(r) }, size = 40.dp, iconSize = 18.dp, enabled = !busy, tint = colors.fgMuted)
        else
            Box(
                Modifier.size(40.dp).clip(CircleShape).background(colors.grad())
                    .clickable(enabled = !busy, onClickLabel = stringResource(R.string.reminder_accept), role = Role.Button) { actions.accept(r) },
                contentAlignment = Alignment.Center,
            ) { Icon(Lucide.Check, size = 18.dp, tint = Color.White) }
        IconButton(Lucide.X, stringResource(R.string.reminder_dismiss), { actions.cancel(r) }, size = 40.dp, iconSize = 18.dp, enabled = !busy)
    }
}

/** A day's reminders, under its name: today in the accent. */
@Composable
private fun DayCard(day: Reminders.Day<Reminder>, now: Long, flash: Long?, actions: RowActions, state: RowState, history: Boolean) {
    val colors = AssistantTheme.colors
    val locale: Locale = LocalConfiguration.current.locales[0]
    val format = remember(locale) { DateTimeFormatter.ofPattern("EEEE, d MMMM", locale) }
    val label = when (day.kind) {
        Reminders.DayKind.Today -> stringResource(R.string.today)
        Reminders.DayKind.Tomorrow -> stringResource(R.string.tomorrow)
        Reminders.DayKind.Other -> day.day.format(format).replaceFirstChar { it.titlecase(locale) }
    }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        T(
            label,
            Modifier.padding(horizontal = 4.dp),
            style = textStyle(0.8125f, weight = 600),
            color = if (day.kind == Reminders.DayKind.Today) colors.accent2 else colors.fgMuted,
        )
        Card(flashing = day.items.any { it.id == flash }) {
            day.items.forEachIndexed { i, r ->
                if (i > 0) Hairline()
                if (history) HistoryRow(r, state, actions) else UpcomingRow(r, now, state, actions)
            }
        }
    }
}

/**
 * A reminder set: its hour, what, its status and where from; marked done
 * with the check or by swiping it right, and moved, edited or cancelled
 * from the menu. The chevron opens its sources and origin.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun UpcomingRow(r: Reminder, now: Long, state: RowState, actions: RowActions) {
    val colors = AssistantTheme.colors
    val haptics = LocalHapticFeedback.current
    val done by rememberUpdatedState { actions.done(r) }
    val swipe = rememberSwipeToDismissBoxState()
    LaunchedEffect(swipe.currentValue) {
        if (swipe.currentValue != SwipeToDismissBoxValue.StartToEnd) return@LaunchedEffect
        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
        done()
        // Back in place; the list drops it once the server has it done.
        swipe.snapTo(SwipeToDismissBoxValue.Settled)
    }
    val doneLabel = stringResource(R.string.reminder_mark_done)
    val open = state.open(r.id)
    SwipeToDismissBox(
        swipe,
        enableDismissFromEndToStart = false,
        backgroundContent = {
            val reach by animateFloatAsState(if (swipe.targetValue == SwipeToDismissBoxValue.StartToEnd) 1f else 0.5f, label = "swipe")
            Row(
                Modifier.fillMaxSize().background(colors.accent2.fade(18f * reach + 4f)).padding(horizontal = 20.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(Lucide.CircleCheck, size = 20.dp, tint = colors.accent2)
                T(doneLabel, style = Text.sm.copy(fontWeight = FontWeight.Medium), color = colors.accent2)
            }
        },
        modifier = Modifier.semantics { customActions = listOf(CustomAccessibilityAction(doneLabel) { done(); true }) },
    ) {
        Row(
            Modifier.fillMaxWidth().background(colors.bg).background(colors.surface.fade(60f))
                .then(state.modifier(r.id))
                .alpha(if (actions.busy(r)) 0.6f else 1f)
                .padding(start = 16.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            T(
                hourOf(r.at),
                Modifier.width(52.dp),
                style = Text.sm.copy(fontWeight = FontWeight.SemiBold, fontFeatureSettings = "tnum"),
                color = if (r.at <= now) colors.warning else colors.fg,
            )
            Column(Modifier.weight(1f).padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    T(
                        r.text,
                        Modifier.weight(1f).clip(RoundedCornerShape(6.dp)).clickable(role = Role.Button) { actions.edit(r) },
                        style = textStyle(0.9375f, weight = 500),
                        color = colors.fg,
                    )
                    ExpandButton(open, stringResource(R.string.reminder_details, r.text)) { state.toggle(r.id) }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    T(statusLabel(r), style = Text.xs.copy(fontWeight = FontWeight.SemiBold), color = colors.fgSubtle)
                }
                if (open) {
                    ReminderDetails(r, actions, history = false)
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        OriginChip(r)
                        if (r.suspect) SuspectChip()
                    }
                }
                actions.error(r)?.let { T(it, style = Text.xs, color = colors.danger) }
                if (actions.pending(r)) Waiting()
            }
            IconButton(Lucide.CircleCheck, doneLabel, { actions.done(r) }, size = 40.dp, iconSize = 18.dp, enabled = !actions.busy(r))
            RowMenu(r, actions)
        }
    }
}

/** The row's "…": move it to a quick time, edit it, or cancel it. */
@Composable
private fun RowMenu(r: Reminder, actions: RowActions) {
    val colors = AssistantTheme.colors
    var open by remember { mutableStateOf(false) }
    val presets = Reminders.presets(System.currentTimeMillis())
    val labels = mapOf(
        Reminders.Preset.Hour to stringResource(R.string.reminder_preset_hour),
        Reminders.Preset.Evening to stringResource(R.string.reminder_preset_evening),
        Reminders.Preset.Tomorrow to stringResource(R.string.reminder_preset_tomorrow),
    )
    Menu(open, { open = it }, title = r.text, width = 256.dp, alignEnd = true, below = true, trigger = { toggle ->
        IconButton(Lucide.Ellipsis, stringResource(R.string.reminder_actions, r.text), toggle, size = 40.dp, iconSize = 18.dp, enabled = !actions.busy(r))
    }) { close ->
        Column(Modifier.padding(6.dp)) {
            SectionLabel(stringResource(R.string.reminder_move))
            for (preset in presets) {
                MenuRow(false, { close(); actions.setAt(r, preset.at) }) {
                    Icon(Lucide.Clock, size = 16.dp, tint = colors.fgSubtle)
                    T(labels.getValue(preset.id), Modifier.weight(1f), style = Text.sm, color = colors.fg)
                    T(hourOf(preset.at), style = Text.sm.copy(fontFeatureSettings = "tnum"), color = colors.fgSubtle)
                }
            }
            Box(Modifier.padding(vertical = 4.dp)) { Hairline() }
            MenuRow(false, { close(); actions.edit(r) }) {
                Icon(Lucide.Pencil, size = 16.dp, tint = colors.fgSubtle)
                T(stringResource(R.string.reminder_edit_action), style = Text.sm, color = colors.fg)
            }
            MenuRow(false, { close(); actions.cancel(r) }) {
                Icon(Lucide.X, size = 16.dp, tint = colors.fgSubtle)
                T(stringResource(R.string.reminder_cancel), style = Text.sm, color = colors.fg)
            }
        }
    }
}

/** One that is over: what, how it ended and when, where from; set again or removed. */
@Composable
private fun HistoryRow(r: Reminder, state: RowState, actions: RowActions) {
    val colors = AssistantTheme.colors
    var confirming by remember { mutableStateOf(false) }
    val (status, tint) = when (r.status) {
        "fired" -> stringResource(R.string.reminder_status_fired) to colors.accent2
        "done" -> stringResource(R.string.reminder_status_done) to colors.success
        "dismissed" -> stringResource(R.string.reminder_status_dismissed) to colors.fgSubtle
        else -> stringResource(R.string.reminder_status_cancelled) to colors.fgSubtle
    }
    val open = state.open(r.id)
    Row(
        Modifier.fillMaxWidth().alpha(if (actions.busy(r)) 0.6f else 1f).then(state.modifier(r.id))
            .padding(start = 16.dp, end = 4.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                T(
                    r.text,
                    Modifier.weight(1f),
                    style = Text.sm.copy(textDecoration = if (r.status == "fired") null else TextDecoration.LineThrough),
                    color = if (r.status == "fired") colors.fg else colors.fgMuted,
                )
                ExpandButton(open, stringResource(R.string.reminder_details, r.text)) { state.toggle(r.id) }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                T(status, style = Text.xs.copy(fontWeight = FontWeight.SemiBold), color = tint)
                T("· ${hourOf(r.closedAt ?: r.at)}", style = Text.xs.copy(fontFeatureSettings = "tnum"), color = colors.fgSubtle, maxLines = 1)
            }
            if (open) {
                ReminderDetails(r, actions, history = true)
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    OriginChip(r)
                    if (r.suspect) SuspectChip()
                }
            }
            actions.error(r)?.let { T(it, style = Text.xs, color = colors.danger) }
            if (actions.pending(r)) Waiting()
        }
        IconButton(Lucide.RotateCcw, stringResource(R.string.reminder_again), { actions.edit(r) }, size = 40.dp, iconSize = 16.dp, enabled = !actions.busy(r))
        IconButton(Lucide.Trash2, stringResource(R.string.reminder_remove), { confirming = true }, size = 40.dp, iconSize = 16.dp, enabled = !actions.busy(r))
    }
    if (confirming) {
        ConfirmDialog(
            stringResource(R.string.reminder_remove_confirm, r.text),
            confirm = stringResource(R.string.reminder_remove),
            onDismiss = { confirming = false },
        ) {
            confirming = false
            actions.remove(r)
        }
    }
}
