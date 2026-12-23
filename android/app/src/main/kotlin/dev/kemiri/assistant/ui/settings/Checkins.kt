package dev.kemiri.assistant.ui.settings

import dev.kemiri.assistant.ui.LocalAssistantName
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.foundation.Canvas
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.WireJson
import dev.kemiri.assistant.offline.CheckinsChange
import dev.kemiri.assistant.offline.Outcome
import dev.kemiri.assistant.offline.changeId
import dev.kemiri.assistant.offline.orThrow
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import dev.kemiri.assistant.data.Checkin
import dev.kemiri.assistant.data.CheckinOverview
import dev.kemiri.assistant.data.CheckinSettings
import dev.kemiri.assistant.data.CheckinWindow
import dev.kemiri.assistant.data.Checkins
import dev.kemiri.assistant.data.Schedule
import dev.kemiri.assistant.ui.AppViewModel
import dev.kemiri.assistant.ui.Route
import dev.kemiri.assistant.ui.components.Chip
import dev.kemiri.assistant.ui.components.IconButton
import dev.kemiri.assistant.ui.components.Orb
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.textStyle
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** `HH:MM` of an instant in the workspace's time zone, as the times are set in. */
private fun clock(ms: Long) = Schedule.toLocalTime(ms).takeLast(5)

/**
 * The Check-ins tab (`CheckinSettings.svelte`): on or off, today's
 * check-ins and those to come, the times with their windows, the evening
 * summary, the nights and the language. Saved on the server as changed.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CheckinsSection(vm: AppViewModel, onSaved: () -> Unit) {
    val colors = AssistantTheme.colors
    val scope = rememberCoroutineScope()
    // The phone's copy until the server's comes; offline, it stays.
    var overview by remember { mutableStateOf(vm.offline.checkins) }
    var error by remember { mutableStateOf<String?>(null) }
    var starting by remember { mutableStateOf(false) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    /** The time being picked: an index into the times, one past them for a new one, or the evening and nights. */
    var picking by remember { mutableStateOf<Pick?>(null) }
    val saveFailed = stringResource(R.string.settings_save_failed)
    val startFailed = stringResource(R.string.checkins_now_failed)
    val needsYou = stringResource(R.string.needs_you_toast)

    // Check-ins go out and get answered while the page is open.
    LaunchedEffect(Unit) {
        while (true) {
            vm.offline.pull("checkins")
            vm.offline.checkins?.let { overview = it }
            if (overview == null) error = vm.offline.error
            now = System.currentTimeMillis()
            delay(30_000)
        }
    }

    fun save(change: (CheckinSettings) -> CheckinSettings) {
        val before = overview ?: return
        val after = change(before.settings)
        if (after == before.settings) return
        overview = before.copy(settings = after)
        error = null
        scope.launch {
            runCatching {
                val patch = Checkins.patch(before.settings, after)
                val was = WireJson.encodeToJsonElement(CheckinSettings.serializer(), before.settings).jsonObject
                val base = JsonObject(patch.keys.associateWith { was[it] ?: JsonNull })
                // Offline too: shown as changed until the server has it.
                when (val o = vm.offline.submit(CheckinsChange(changeId(), System.currentTimeMillis(), patch, base)).orThrow(needsYou)) {
                    is Outcome.Sent -> o.result as CheckinOverview
                    else -> before.copy(settings = after)
                }
            }
                .onSuccess {
                    overview = it
                    onSaved()
                    vm.offline.pull("checkins")
                }
                .onFailure {
                    overview = before
                    error = saveFailed.format(it.message ?: it.javaClass.simpleName)
                }
        }
    }

    val current = overview
    if (current == null) {
        Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
            val failed = error
            if (failed != null) T(failed, style = Text.sm, color = colors.danger) else Orb(size = 28.dp, active = true)
        }
        return
    }
    val settings = current.settings

    // The switch, under what check-ins are.
    val heroShape = RoundedCornerShape(16.dp)
    Column(
        Modifier.fillMaxWidth().clip(heroShape)
            .background(Brush.radialGradient(listOf(colors.accent3.fade(10f), Color.Transparent), radius = 900f, center = androidx.compose.ui.geometry.Offset.Zero))
            .background(colors.surface.fade(60f)).border(1.dp, colors.border, heroShape),
    ) {
        Row(Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(40.dp).clip(RoundedCornerShape(14.dp)).background(colors.grad()), contentAlignment = Alignment.Center) {
                Icon(Lucide.MessageCircleHeart, size = 20.dp, tint = Color.White)
            }
            T(stringResource(R.string.checkins_intro, LocalAssistantName.current), Modifier.weight(1f), style = Text.sm, color = colors.fgMuted)
        }
        SettingRow(stringResource(R.string.checkins_enabled), stringResource(R.string.checkins_enabled_hint)) {
            Switch(settings.enabled, stringResource(R.string.checkins_enabled)) { save { it.copy(enabled = !it.enabled) } }
        }
    }
    error?.let { T(it, Modifier.padding(horizontal = 4.dp).padding(top = 4.dp), style = Text.sm, color = colors.danger) }

    // Today.
    Row(Modifier.fillMaxWidth().padding(top = 20.dp), verticalAlignment = Alignment.CenterVertically) {
        Heading(stringResource(R.string.checkins_today), Modifier.weight(1f))
        Chip({
            starting = true
            error = null
            scope.launch {
                runCatching { vm.api.checkInNow() }
                    .onSuccess {
                        vm.refreshSessions()
                        vm.navigate(Route.Chat(it))
                    }
                    .onFailure { error = startFailed.format(it.message ?: it.javaClass.simpleName) }
                starting = false
            }
        }, height = 28.dp, enabled = !starting, color = colors.accent2) {
            Icon(Lucide.Sparkles, size = 14.dp)
            T(stringResource(R.string.checkins_now), style = Text.xs)
        }
    }
    Card {
        val entries = timelineOf(current)
        if (entries.isEmpty()) {
            T(
                stringResource(if (settings.enabled) R.string.checkins_today_empty else R.string.checkins_off),
                Modifier.padding(horizontal = 16.dp, vertical = 20.dp),
                style = Text.sm,
                color = colors.fgSubtle,
            )
        }
        entries.forEachIndexed { i, entry ->
            if (i > 0) Divider()
            when (entry) {
                is Entry.Sent -> CheckinRow(entry.checkin) { id -> vm.navigate(Route.Chat(id)) }
                is Entry.Upcoming -> UpcomingRow(entry.window, now)
            }
        }
    }

    // When to ask.
    Heading(stringResource(R.string.checkins_times), Modifier.padding(top = 20.dp))
    Hint(stringResource(R.string.checkins_times_hint, LocalAssistantName.current))
    Card {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            settings.times.forEachIndexed { i, time ->
                val shift = if (settings.adaptive) current.shifts[time] ?: 0 else 0
                val night = Checkins.inQuiet(Checkins.minutesOf(time), settings.quiet)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TimeField(time) { picking = Pick.Time(i) }
                    IconButton(Lucide.X, stringResource(R.string.checkins_time_remove, time), {
                        save { it.copy(times = it.times.filterIndexed { j, _ -> j != i }) }
                    }, size = 32.dp, iconSize = 16.dp)
                    when {
                        night -> T(stringResource(R.string.checkins_time_night), Modifier.weight(1f), style = Text.xs, color = colors.warning)
                        shift != 0 -> T(stringResource(R.string.checkins_shifted, Checkins.shifted(time, shift)), Modifier.weight(1f), style = Text.xs, color = colors.fgSubtle)
                    }
                }
            }
            val next = Checkins.nextTime(settings.times)
            if (next != null) {
                Chip({ save { it.copy(times = Checkins.sorted(it.times + next)) } }, Modifier.padding(start = 0.dp), color = colors.accent2) {
                    Icon(Lucide.Plus, size = 16.dp)
                    T(stringResource(R.string.checkins_time_add))
                }
            }
        }
        Divider()
        Column(Modifier.padding(start = 16.dp, end = 12.dp, top = 12.dp, bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            T(stringResource(R.string.checkins_window), style = Text.sm.copy(fontWeight = FontWeight.Medium), color = colors.fg)
            T(stringResource(R.string.checkins_window_hint), style = Text.xs, color = colors.fgSubtle)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                for (minutes in Checkins.WINDOWS) {
                    Choice(stringResource(R.string.checkins_window_value, minutes.toString()), settings.window == minutes) {
                        save { it.copy(window = minutes) }
                    }
                }
            }
        }
        Divider()
        SettingRow(stringResource(R.string.checkins_adaptive), stringResource(R.string.checkins_adaptive_hint)) {
            Switch(settings.adaptive, stringResource(R.string.checkins_adaptive)) { save { it.copy(adaptive = !it.adaptive) } }
        }
    }

    // The evening summary.
    Heading(stringResource(R.string.checkins_evening), Modifier.padding(top = 20.dp))
    Hint(stringResource(R.string.checkins_evening_hint))
    Card {
        SettingRow(stringResource(R.string.checkins_evening), null) {
            TimeField(settings.evening.at, enabled = settings.evening.enabled) { picking = Pick.Evening }
            Switch(settings.evening.enabled, stringResource(R.string.checkins_evening)) {
                save { it.copy(evening = it.evening.copy(enabled = !it.evening.enabled)) }
            }
        }
    }

    // Nights.
    Heading(stringResource(R.string.checkins_nights), Modifier.padding(top = 20.dp))
    Hint(stringResource(R.string.checkins_nights_hint))
    Card {
        FlowRow(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                T(stringResource(R.string.checkins_nights_from), style = Text.sm, color = colors.fgMuted)
                TimeField(settings.quiet.from) { picking = Pick.QuietFrom }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                T(stringResource(R.string.checkins_nights_to), style = Text.sm, color = colors.fgMuted)
                TimeField(settings.quiet.to) { picking = Pick.QuietTo }
            }
        }
    }

    // Language.
    Heading(stringResource(R.string.checkins_language), Modifier.padding(top = 20.dp))
    Card {
        FlowRow(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            for (language in Checkins.LANGUAGES) {
                val label = when (language) {
                    "ro" -> "Română"
                    "en" -> "English"
                    else -> stringResource(R.string.checkins_language_auto)
                }
                Choice(label, settings.language == language) { save { it.copy(language = language) } }
            }
        }
    }
    Footnote(stringResource(R.string.checkins_kept))

    picking?.let { pick ->
        val start = when (pick) {
            is Pick.Time -> settings.times.getOrNull(pick.index)
            Pick.Evening -> settings.evening.at
            Pick.QuietFrom -> settings.quiet.from
            Pick.QuietTo -> settings.quiet.to
        } ?: return@let
        TimeDialog(start, onDismiss = { picking = null }) { time ->
            picking = null
            save {
                when (pick) {
                    is Pick.Time -> it.copy(times = Checkins.sorted(it.times.mapIndexed { j, t -> if (j == pick.index) time else t }))
                    Pick.Evening -> it.copy(evening = it.evening.copy(at = time))
                    Pick.QuietFrom -> it.copy(quiet = it.quiet.copy(from = time))
                    Pick.QuietTo -> it.copy(quiet = it.quiet.copy(to = time))
                }
            }
        }
    }
}

private sealed interface Pick {
    data class Time(val index: Int) : Pick
    data object Evening : Pick
    data object QuietFrom : Pick
    data object QuietTo : Pick
}

private sealed interface Entry {
    data class Sent(val checkin: Checkin) : Entry
    data class Upcoming(val window: CheckinWindow) : Entry
}

/** Today as a timeline: what went out or was skipped, then what is still to come. */
private fun timelineOf(overview: CheckinOverview): List<Entry> =
    overview.today.map { Entry.Sent(it) } + overview.upcoming.map { Entry.Upcoming(it) }

@Composable
private fun labelOf(kind: String, slot: String) = when (kind) {
    "evening" -> stringResource(R.string.checkin_label_evening)
    "manual" -> stringResource(R.string.checkin_label_manual)
    else -> stringResource(R.string.checkin_label, slot)
}

@Composable
private fun statusOf(status: String) = stringResource(
    when (status) {
        "sending" -> R.string.checkins_status_sending
        "pending" -> R.string.checkins_status_pending
        "answered" -> R.string.checkins_status_answered
        "finished" -> R.string.checkins_status_finished
        "ignored" -> R.string.checkins_status_ignored
        "skipped" -> R.string.checkins_status_skipped
        else -> R.string.checkins_status_failed
    },
)

@Composable
private fun reasonOf(reason: String): String? = when (reason) {
    "phone" -> R.string.checkins_reason_phone
    "burst" -> R.string.checkins_reason_burst
    "window" -> R.string.checkins_reason_window
    "manual" -> R.string.checkins_reason_manual
    "busy" -> R.string.checkins_reason_busy
    "missed" -> R.string.checkins_reason_missed
    "close" -> R.string.checkins_reason_close
    "quiet" -> R.string.checkins_reason_quiet
    "nothing-new" -> R.string.checkins_reason_nothing_new
    else -> null
}?.let { stringResource(it, LocalAssistantName.current) }

@Composable
private fun CheckinRow(c: Checkin, onOpen: (String) -> Unit) {
    val colors = AssistantTheme.colors
    val tint = when (c.status) {
        "pending", "sending" -> colors.accent2
        "answered", "finished" -> colors.success
        "failed" -> colors.danger
        else -> colors.fgSubtle
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        T(clock(c.sentAt ?: c.coversFrom), Modifier.width(44.dp), style = Text.sm.copy(fontWeight = FontWeight.Medium), color = colors.fg)
        Box(Modifier.padding(top = 6.dp).size(10.dp).clip(CircleShape).background(tint))
        Column(Modifier.weight(1f)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                T(labelOf(c.kind, c.slot), style = Text.sm.copy(fontWeight = FontWeight.Medium), color = colors.fg)
                T(statusOf(c.status), style = Text.xs, color = if (tint == colors.fgSubtle) colors.fgSubtle else tint)
            }
            (c.error ?: c.reason?.let { reasonOf(it) })?.let { T(it, style = Text.xs, color = colors.fgSubtle) }
            if (c.writes.isNotEmpty()) {
                T(
                    "${stringResource(R.string.checkins_saved_to)} ${c.writes.joinToString(", ") { it.removeSuffix(".md") }}",
                    style = Text.xs,
                    color = colors.fgMuted,
                )
            }
        }
        c.sessionId?.let { id ->
            Chip({ onOpen(id) }, height = 28.dp, padding = androidx.compose.foundation.layout.PaddingValues(horizontal = 8.dp)) {
                T(stringResource(R.string.checkins_open), style = Text.xs)
                Icon(Lucide.ArrowRight, size = 14.dp)
            }
        }
    }
}

@Composable
private fun UpcomingRow(w: CheckinWindow, now: Long) {
    val colors = AssistantTheme.colors
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        T(Checkins.shifted(w.slot, w.shift), Modifier.width(44.dp), style = Text.sm.copy(fontWeight = FontWeight.Medium), color = colors.fgSubtle)
        val dash = colors.borderStrong
        Canvas(Modifier.padding(top = 6.dp).size(10.dp)) {
            drawCircle(dash, style = Stroke(width = 1.5.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(3f, 3f))))
        }
        Column(Modifier.weight(1f)) {
            T(labelOf(w.kind, w.slot), style = Text.sm.copy(fontWeight = FontWeight.Medium), color = colors.fgMuted)
            T(
                if (w.from <= now) stringResource(R.string.checkins_open_now, clock(w.to))
                else stringResource(R.string.checkins_upcoming, clock(w.from), clock(w.to)),
                style = Text.xs,
                color = colors.fgSubtle,
            )
        }
    }
}

/** A time the user taps to change, as the web's `<input type="time">`. */
@Composable
private fun TimeField(time: String, enabled: Boolean = true, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(10.dp)
    Chip(
        onClick,
        Modifier.border(1.dp, colors.border, shape),
        height = 32.dp,
        enabled = enabled,
        color = colors.fg,
        background = colors.bg,
    ) {
        Icon(Lucide.Clock, size = 14.dp, tint = colors.fgSubtle)
        T(time, style = textStyle(0.8125f, weight = 500))
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TimeDialog(start: String, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    val colors = AssistantTheme.colors
    val minutes = Checkins.minutesOf(start)
    val state = rememberTimePickerState(minutes / 60, minutes % 60, is24Hour = true)
    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton({ onPick(Checkins.timeOf(state.hour * 60 + state.minute)) }) {
                T(stringResource(R.string.task_save), color = colors.accent2)
            }
        },
        dismissButton = { TextButton(onDismiss) { T(stringResource(R.string.cancel), color = colors.fgMuted) } },
        text = { TimePicker(state) },
        containerColor = colors.bg,
    )
}
