package dev.kemiri.assistant.ui.chat

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.border
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.selection.toggleable
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.SessionSummary
import dev.kemiri.assistant.data.Tags
import dev.kemiri.assistant.offline.ChatHit
import dev.kemiri.assistant.ui.notes.Filter
import dev.kemiri.assistant.ui.components.Chip
import dev.kemiri.assistant.ui.components.GradientText
import dev.kemiri.assistant.ui.components.IconButton
import dev.kemiri.assistant.ui.components.Orb
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.icons.LucideIcon
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.tasks.ConfirmDialog
import dev.kemiri.assistant.ui.theme.textStyle
import java.util.Calendar
import kotlinx.coroutines.delay

/** The footer's controls, as the web's: the bell, the language and the settings. */
data class SidebarFooter(
    val locale: String,
    val onLocale: () -> Unit,
    val onSettings: () -> Unit,
    val settingsActive: Boolean = false,
    val bell: (@Composable () -> Unit)? = null,
    val error: String? = null,
    /** How the phone's copy is, while the server is out of reach. */
    val status: String? = null,
)

/**
 * The chat list (`Sidebar.svelte`): new chat, tasks, notes, chats by day, and
 * a footer with the notifications bell, the language and the settings.
 * Long-pressing a chat offers to delete it, where the web shows a trash button.
 */
@Composable
fun Sidebar(
    sessions: List<SessionSummary>?,
    activeId: String?,
    tasksActive: Boolean,
    notesActive: Boolean,
    phoneActive: Boolean,
    remindersActive: Boolean,
    ticketsActive: Boolean,
    /** Suggestions waiting, counted next to Reminders. */
    remindersBadge: Int,
    onNewChat: () -> Unit,
    onTasks: (() -> Unit)?,
    onNotes: (() -> Unit)?,
    onPhone: (() -> Unit)?,
    onReminders: () -> Unit,
    onTickets: () -> Unit,
    artifactsActive: Boolean = false,
    onArtifacts: () -> Unit = {},
    onChat: (String) -> Unit,
    onDeleteChat: (String) -> Unit,
    footer: SidebarFooter,
    modifier: Modifier = Modifier,
    onCollapse: (() -> Unit)? = null,
    /** The tag the list is filtered by, and how to change it (null shows all). */
    filter: String? = null,
    onFilter: (String?) -> Unit = {},
    /** Searches the chats' names and what they say; without it, no search field. */
    search: (suspend (String) -> List<ChatHit>)? = null,
    /** Changes made offline that wait for the user to decide, and how to see them. */
    needsYou: Int = 0,
    onNeedsYou: () -> Unit = {},
) {
    val colors = AssistantTheme.colors
    val filterLabel = stringResource(R.string.chats_filter)
    val labels = listOf(
        stringResource(R.string.today),
        stringResource(R.string.yesterday),
        stringResource(R.string.previous_7_days),
        stringResource(R.string.previous_30_days),
        stringResource(R.string.older),
    )
    val tagCounts = remember(sessions) { Tags.count(sessions ?: emptyList()) }
    // A tag no chat has anymore filters nothing.
    val active = filter?.takeIf { f -> tagCounts.any { it.first == f } }
    val shown = remember(sessions, active) { if (active == null) sessions else sessions?.filter { active in it.tags } }
    val groups = remember(shown, labels) { group(shown ?: emptyList(), labels) }
    // The chat asked about, while the dialog is up.
    var deleting by remember { mutableStateOf<SessionSummary?>(null) }
    val query = rememberTextFieldState()
    val searching = query.text.toString().trim()
    var hits by remember { mutableStateOf<List<ChatHit>?>(null) }
    LaunchedEffect(searching, sessions) {
        if (searching.isEmpty() || search == null) {
            hits = null
            return@LaunchedEffect
        }
        delay(150)
        hits = search(searching)
    }

    Column(modifier.fillMaxHeight()) {
        Row(
            Modifier.windowInsetsPadding(WindowInsets.statusBars).padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Orb(size = 24.dp)
            GradientText(stringResource(R.string.app_name), Text.lg.copy(fontWeight = FontWeight.Bold, letterSpacing = (-0.025).em))
            if (onCollapse != null) {
                Spacer(Modifier.weight(1f))
                IconButton(Lucide.PanelLeft, stringResource(R.string.hide_sidebar), onCollapse)
            }
        }

        Column(Modifier.padding(horizontal = 12.dp).padding(bottom = 8.dp)) {
            NewChatButton(onNewChat)
            if (needsYou > 0) {
                Spacer(Modifier.height(4.dp))
                Item(Lucide.TriangleAlert, stringResource(R.string.needs_you_drawer), false, onNeedsYou, badge = needsYou)
            }
            Spacer(Modifier.height(4.dp))
            Item(Lucide.AlarmClock, stringResource(R.string.reminders), remindersActive, onReminders, badge = remindersBadge)
            Spacer(Modifier.height(4.dp))
            Item(Lucide.Ticket, stringResource(R.string.tickets), ticketsActive, onTickets)
            Spacer(Modifier.height(4.dp))
            Item(Lucide.Puzzle, stringResource(R.string.artifacts), artifactsActive, onArtifacts)
            if (onTasks != null) {
                Spacer(Modifier.height(4.dp))
                Item(Lucide.CalendarClock, stringResource(R.string.tasks), tasksActive, onTasks)
            }
            if (onNotes != null) {
                Spacer(Modifier.height(4.dp))
                Item(Lucide.NotebookText, stringResource(R.string.notes), notesActive, onNotes)
            }
            if (onPhone != null) {
                Spacer(Modifier.height(4.dp))
                Item(Lucide.Smartphone, stringResource(R.string.phone_notifications), phoneActive, onPhone)
            }
        }

        if (search != null) Box(Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) { Filter(query, stringResource(R.string.chats_search)) }

        if (tagCounts.isNotEmpty() && searching.isEmpty()) {
            LazyRow(
                Modifier.fillMaxWidth().semantics { contentDescription = filterLabel },
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                item(key = "all") { FilterChip(stringResource(R.string.chats_filter_all), null, active == null) { onFilter(null) } }
                items(tagCounts, key = { it.first }) { (tag, count) ->
                    FilterChip(tagLabel(tag), count, active == tag) { onFilter(if (active == tag) null else tag) }
                }
            }
        }

        LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(start = 12.dp, end = 12.dp, bottom = 12.dp)) {
            val found = hits
            when {
                searching.isNotEmpty() && found != null -> {
                    if (found.isEmpty()) item(key = "no-hits") {
                        T(
                            stringResource(R.string.chats_search_none, searching),
                            Modifier.fillMaxWidth().padding(vertical = 32.dp),
                            style = Text.sm.copy(textAlign = androidx.compose.ui.text.style.TextAlign.Center),
                            color = colors.fgSubtle,
                        )
                    }
                    items(found, key = { "hit:${it.chat.id}" }) { hit ->
                        HitRow(hit, hit.chat.id == activeId, Modifier.animateItem()) { onChat(hit.chat.id) }
                    }
                }
                sessions == null -> items(5) { i ->
                    val pulse by rememberInfiniteTransition(label = "skeleton").animateFloat(
                        1f, 0.5f, infiniteRepeatable(tween(1000), RepeatMode.Reverse), label = "skeleton-pulse",
                    )
                    Box(
                        Modifier.padding(12.dp).fillMaxWidth((85 - i * 9) / 100f).height(16.dp)
                            .graphicsLayer { alpha = pulse }.clip(RoundedCornerShape(4.dp)).background(colors.surface2),
                    )
                }
                groups.isEmpty() -> item {
                    T(
                        stringResource(if (active != null) R.string.chats_filter_empty else R.string.no_chats),
                        Modifier.fillMaxWidth().padding(vertical = 32.dp),
                        style = Text.sm.copy(textAlign = androidx.compose.ui.text.style.TextAlign.Center),
                        color = colors.fgSubtle,
                    )
                }
                else -> for ((label, list) in groups) {
                    item(key = "label:$label") {
                        T(
                            label.uppercase(),
                            Modifier.padding(start = 12.dp, end = 12.dp, top = 16.dp, bottom = 6.dp).animateItem(),
                            style = textStyle(0.6875f, weight = 600, letterSpacing = 0.025f),
                            color = colors.fgSubtle,
                        )
                    }
                    items(list, key = { it.id }) { session ->
                        SessionRow(session, session.id == activeId, Modifier.animateItem(), onLongClick = { deleting = session }) { onChat(session.id) }
                    }
                }
            }
        }

        if (footer.status != null) {
            Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))
            T(footer.status, Modifier.padding(horizontal = 16.dp, vertical = 8.dp), style = Text.xs, color = colors.warning)
        }
        if (footer.error != null) {
            Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))
            T(footer.error, Modifier.padding(horizontal = 16.dp, vertical = 8.dp), style = Text.xs, color = colors.danger)
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))
        Row(
            Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.navigationBars).padding(start = 16.dp, end = 12.dp, top = 10.dp, bottom = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            T("pi · ${stringResource(R.string.workspace_label)}", Modifier.weight(1f), style = Text.xs, color = colors.fgSubtle, truncate = true)
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                footer.bell?.invoke()
                Chip(footer.onLocale, height = 28.dp, padding = PaddingValues(horizontal = 8.dp), color = colors.fgSubtle, label = stringResource(R.string.language)) {
                    Icon(Lucide.Languages, size = 14.dp)
                    T(footer.locale.uppercase(), style = Text.xs)
                }
                Chip(
                    footer.onSettings,
                    height = 28.dp,
                    padding = PaddingValues(horizontal = 8.dp),
                    color = if (footer.settingsActive) colors.accent2 else colors.fgSubtle,
                    label = stringResource(R.string.settings),
                ) {
                    Icon(Lucide.Settings, size = 14.dp)
                }
            }
        }
    }

    deleting?.let { session ->
        ConfirmDialog(
            stringResource(R.string.chat_delete_confirm, session.title),
            confirm = stringResource(R.string.chat_delete_action),
            onDismiss = { deleting = null },
            detail = stringResource(R.string.chat_delete_body),
            danger = true,
        ) {
            deleting = null
            onDeleteChat(session.id)
        }
    }
}

/** How a tag reads: the ones the assistant sets by name, the user's as typed. */
@Composable
fun tagLabel(tag: String): String = when (tag) {
    Tags.CHECKIN -> stringResource(R.string.tag_check_in)
    Tags.TASK -> stringResource(R.string.tag_task)
    else -> tag
}

/** The web's `.filter`: a small outlined pill, tinted when on. */
@Composable
private fun FilterChip(label: String, count: Int?, on: Boolean, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(999.dp)
    val border by animateColorAsState(if (on) colors.accent2.fade(60f) else colors.border, tween(150), label = "filter-border")
    Row(
        Modifier.height(28.dp).clip(shape).background(if (on) colors.accent2.fade(14f) else Color.Transparent)
            .border(1.dp, border, shape)
            .toggleable(on, role = Role.Tab) { onClick() }
            .padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        T(label, style = Text.xs.copy(fontWeight = FontWeight.Medium), color = if (on) colors.fg else colors.fgMuted)
        if (count != null) T(count.toString(), style = Text.xs, color = colors.fgSubtle)
    }
}

private fun group(sessions: List<SessionSummary>, labels: List<String>): List<Pair<String, List<SessionSummary>>> {
    val startOfToday = Calendar.getInstance().apply {
        set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
    }.timeInMillis
    val day = 86_400_000L
    val buckets = List(5) { mutableListOf<SessionSummary>() }
    for (s in sessions) {
        val i = when {
            s.modified >= startOfToday -> 0
            s.modified >= startOfToday - day -> 1
            s.modified >= startOfToday - 7 * day -> 2
            s.modified >= startOfToday - 30 * day -> 3
            else -> 4
        }
        buckets[i].add(s)
    }
    return labels.zip(buckets).filter { it.second.isNotEmpty() }
}

@Composable
private fun NewChatButton(onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val bg by animateColorAsState(colors.accent2.fade(if (pressed) 18f else 10f), tween(150), label = "new-chat")
    Row(
        Modifier.fillMaxWidth().height(40.dp).clip(RoundedCornerShape(12.dp)).background(bg)
            .clickable(interaction, indication = null, onClick = onClick).padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(Lucide.SquarePen, size = 16.dp, tint = colors.fg)
        T(stringResource(R.string.new_chat), style = Text.sm.copy(fontWeight = FontWeight.Medium), color = colors.fg)
    }
}

/** `.item`: muted, surface-2 while pressed; the active one bold with an accent edge. */
@Composable
private fun ItemSurface(
    active: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    onLongClick: (() -> Unit)? = null,
    onLongClickLabel: String? = null,
    content: @Composable (Color) -> Unit,
) {
    val colors = AssistantTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val bg by animateColorAsState(if (active || pressed) colors.surface2 else Color.Transparent, tween(150), label = "item-bg")
    val fg by animateColorAsState(if (active || pressed) colors.fg else colors.fgMuted, tween(150), label = "item-fg")
    Box(
        modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(bg)
            .drawBehind { if (active) drawRect(colors.accent2, size = Size(2.dp.toPx(), size.height)) }
            .combinedClickable(interaction, indication = null, onLongClickLabel = onLongClickLabel, onLongClick = onLongClick, onClick = onClick),
    ) { content(fg) }
}

@Composable
private fun Item(icon: LucideIcon, label: String, active: Boolean, onClick: () -> Unit, badge: Int = 0) {
    val colors = AssistantTheme.colors
    val count = stringResource(R.string.reminders_badge, badge.toString())
    ItemSurface(active, onClick) { fg ->
        Row(
            Modifier.height(40.dp).padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon(icon, size = 16.dp, tint = fg)
            T(label, Modifier.weight(1f), style = Text.sm.copy(fontWeight = if (active) FontWeight(550) else FontWeight.Normal), color = fg)
            if (badge > 0) {
                Box(
                    Modifier.height(20.dp).widthIn(min = 20.dp).clip(CircleShape).background(colors.accent2)
                        .semantics { contentDescription = count }.padding(horizontal = 6.dp),
                    contentAlignment = Alignment.Center,
                ) { T(badge.toString(), style = textStyle(0.6875f, weight = 600).copy(fontFeatureSettings = "tnum"), color = Color.White) }
            }
        }
    }
}

/** A chat a search found: its name, and the line where the words are. */
@Composable
private fun HitRow(hit: ChatHit, active: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    ItemSurface(active, onClick, modifier) { fg ->
        Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
            T(hit.chat.title, style = Text.sm.copy(fontWeight = if (active) FontWeight(550) else FontWeight.Normal), color = fg, truncate = true)
            if (hit.snippet != null) T(hit.snippet, style = Text.xs, color = colors.fgSubtle, maxLines = 2)
        }
    }
}

@Composable
private fun SessionRow(session: SessionSummary, active: Boolean, modifier: Modifier, onLongClick: () -> Unit, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    val haptics = LocalHapticFeedback.current
    val longClick = {
        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
        onLongClick()
    }
    ItemSurface(active, onClick, modifier, longClick, stringResource(R.string.chat_delete)) { fg ->
        Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            T(
                session.title,
                Modifier.weight(1f),
                style = Text.sm.copy(fontWeight = if (active) FontWeight(550) else FontWeight.Normal),
                color = fg,
                truncate = true,
            )
            if (session.streaming) {
                val pulse by rememberInfiniteTransition(label = "streaming").animateFloat(
                    1f, 0.5f, infiniteRepeatable(tween(1000), RepeatMode.Reverse), label = "streaming-pulse",
                )
                Spacer(Modifier.width(8.dp))
                Box(Modifier.size(6.dp).graphicsLayer { alpha = pulse }.clip(CircleShape).background(colors.accent3))
            }
        }
    }
}
