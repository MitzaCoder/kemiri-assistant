package dev.kemiri.assistant.ui.notes

import dev.kemiri.assistant.ui.LocalAssistantName
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.ApiException
import dev.kemiri.assistant.data.Note
import dev.kemiri.assistant.data.NoteProperty
import dev.kemiri.assistant.data.NoteSummary
import dev.kemiri.assistant.ui.AppViewModel
import dev.kemiri.assistant.ui.Route
import dev.kemiri.assistant.ui.chat.Chrome
import dev.kemiri.assistant.ui.chat.PageHeader
import dev.kemiri.assistant.ui.chat.timeText
import dev.kemiri.assistant.ui.components.Chip
import dev.kemiri.assistant.ui.components.IconButton
import dev.kemiri.assistant.ui.components.Orb
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.rise
import dev.kemiri.assistant.ui.components.windowWidthDp
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.markdown.Markdown
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import dev.kemiri.assistant.ui.theme.textStyle
import kotlinx.coroutines.delay
import java.text.Normalizer

/** the assistant writes notes while you read; pages poll while on screen, as the web's do. */
@Composable
internal fun Polling(key: Any, load: suspend () -> Unit) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(key) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                load()
                delay(10_000)
            }
        }
    }
}

/** The web's `max-w-3xl` column with `px-4 sm:px-6`. */
@Composable
internal fun sidePadding(): Dp {
    val width = windowWidthDp()
    return ((width - 768) / 2).coerceAtLeast(0f).dp + if (width >= 640) 24.dp else 16.dp
}

/** Lowercase without diacritics, so "masina" finds "Mașina". */
private fun fold(text: String) =
    Normalizer.normalize(text, Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "").lowercase()

/**
 * The Obsidian vault, read-only (`NotesView.svelte`): notes newest first,
 * narrowed by folder or by a filter on their names.
 */
@Composable
fun NotesScreen(vm: AppViewModel, chrome: Chrome) {
    val colors = AssistantTheme.colors
    var folder by rememberSaveable { mutableStateOf<String?>(null) }
    val query = rememberTextFieldState()
    // The phone's copy of the vault, got again while on screen if it changed.
    Polling(Unit) { vm.offline.pull("notes") }
    val kept = vm.offline.notes
    val error = vm.offline.error.takeIf { kept == null && vm.offline.loaded }

    val list = remember(kept) { kept?.map { NoteSummary(it.path, it.title, it.folder, it.modified) } }
    val folders = remember(list) { list.orEmpty().map { it.folder.substringBefore('/') }.filter { it.isNotEmpty() }.distinct().sorted() }
    // Names and what the notes say, folded once per copy.
    val haystacks = remember(kept) { kept.orEmpty().associate { it.path to fold("${it.path}\n${it.body}") } }
    val words = fold(query.text.toString()).split(Regex("\\s+")).filter { it.isNotEmpty() }
    val shown = list.orEmpty().filter { n ->
        (folder == null || n.folder == folder || n.folder.startsWith("$folder/")) && words.all { haystacks[n.path]?.contains(it) == true }
    }

    Column(Modifier.fillMaxSize().imePadding()) {
        PageHeader(chrome, stringResource(R.string.notes))
        val side = sidePadding()
        LazyColumn(
            Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.navigationBars),
            contentPadding = PaddingValues(start = side, end = side, top = 8.dp, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item { T(stringResource(R.string.notes_intro, LocalAssistantName.current), style = Text.sm, color = colors.fgMuted) }
            when {
                list == null && error != null -> item { T(error ?: "", style = Text.sm, color = colors.danger) }
                list == null -> item { Box(Modifier.fillMaxWidth().padding(vertical = 48.dp), contentAlignment = Alignment.Center) { Orb(size = 32.dp, active = true) } }
                list.isEmpty() -> item {
                    Column(Modifier.fillMaxWidth().padding(vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Icon(Lucide.NotebookText, size = 32.dp, tint = colors.fgSubtle)
                        T(stringResource(R.string.notes_empty, LocalAssistantName.current), style = Text.sm.copy(textAlign = androidx.compose.ui.text.style.TextAlign.Center), color = colors.fgSubtle)
                    }
                }
                else -> {
                    item(key = "filter") { Filter(query) }
                    if (folders.size > 1) item(key = "folders") { Folders(folders, folder) { folder = it } }
                    if (shown.isEmpty()) item(key = "none") {
                        T(
                            stringResource(R.string.notes_no_match, query.text.toString().trim()),
                            Modifier.fillMaxWidth().padding(vertical = 32.dp),
                            style = Text.sm.copy(textAlign = androidx.compose.ui.text.style.TextAlign.Center),
                            color = colors.fgSubtle,
                        )
                    } else item(key = "list") { NoteList(shown) { vm.openNote(it.path) } }
                }
            }
        }
    }
}

/** The filter field: `.search`, a rounded field whose border turns indigo with focus. */
@Composable
internal fun Filter(query: androidx.compose.foundation.text.input.TextFieldState, placeholder: String = stringResource(R.string.notes_filter)) {
    val colors = AssistantTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val border by animateColorAsState(if (focused) colors.accent2 else colors.border, tween(150), label = "filter")
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier.fillMaxWidth().height(40.dp).clip(shape).background(colors.bg).border(1.dp, border, shape).padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(Lucide.Search, size = 16.dp, tint = colors.fgSubtle)
        Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            if (query.text.isEmpty()) T(placeholder, style = Text.base, color = colors.fgSubtle, truncate = true)
            BasicTextField(
                query,
                Modifier.fillMaxWidth(),
                textStyle = Text.base.copy(color = colors.fg),
                cursorBrush = SolidColor(colors.accent2),
                lineLimits = TextFieldLineLimits.SingleLine,
                interactionSource = interaction,
            )
        }
    }
}

/** Folder chips: all, or one top-level folder; the chosen one on --surface-2. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Folders(folders: List<String>, value: String?, onChange: (String?) -> Unit) {
    val colors = AssistantTheme.colors
    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        for (folder in listOf(null) + folders) {
            val on = folder == value
            val bg by animateColorAsState(if (on) colors.surface2 else Color.Transparent, tween(150), label = "folder")
            Box(
                Modifier.height(32.dp).clip(CircleShape).background(bg).clickable { onChange(folder) }.padding(horizontal = 12.dp),
                contentAlignment = Alignment.Center,
            ) {
                T(folder ?: stringResource(R.string.notes_all), style = Text.sm.copy(fontWeight = FontWeight.Medium), color = if (on) colors.fg else colors.fgMuted, maxLines = 1)
            }
        }
    }
}

/** The notes in one card, a hairline between rows. */
@Composable
private fun NoteList(notes: List<NoteSummary>, onOpen: (NoteSummary) -> Unit) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(16.dp)
    Column(Modifier.fillMaxWidth().clip(shape).background(colors.surface.fade(60f)).border(1.dp, colors.border, shape)) {
        notes.forEachIndexed { i, note ->
            if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))
            NoteRow(note) { onOpen(note) }
        }
    }
}

@Composable
private fun NoteRow(note: NoteSummary, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val bg by animateColorAsState(if (pressed) colors.surface2 else Color.Transparent, tween(150), label = "note-row")
    Row(
        Modifier.fillMaxWidth().background(bg).clickable(interaction, indication = null, onClick = onClick).padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(Lucide.FileText, size = 16.dp, tint = colors.fgSubtle)
        Column(Modifier.weight(1f)) {
            T(note.title, style = textStyle(0.9375f, weight = 500), color = colors.fg, truncate = true)
            if (note.folder.isNotEmpty()) T(note.folder, style = Text.xs, color = colors.fgSubtle, truncate = true)
        }
        T(timeText(note.modified), style = Text.xs.copy(fontFeatureSettings = "tnum"), color = colors.fgSubtle, maxLines = 1)
    }
}

/** A note's page state: the note, or why there is none. */
private class NoteState {
    var note by mutableStateOf<Note?>(null)
    var missing by mutableStateOf(false)
    var error by mutableStateOf<String?>(null)
}

/**
 * One note (`NoteView.svelte`): its folder and last edit, the title,
 * frontmatter as properties, the markdown as chat replies draw it, and the
 * notes linking here. Wikilinks open the note they name over this one.
 */
@Composable
fun NoteScreen(vm: AppViewModel, chrome: Chrome, path: String) {
    val colors = AssistantTheme.colors
    val state = remember(path) { NoteState() }
    Polling(path) { vm.offline.pull("notes") }
    // From the phone's copy of the vault; missing once it is read without it.
    val kept = vm.offline.notes
    state.note = kept?.firstOrNull { it.path == path }
    state.missing = kept != null && state.note == null
    state.error = vm.offline.error.takeIf { kept == null && vm.offline.loaded }

    Column(Modifier.fillMaxSize()) {
        // Back to where the note was opened: the list, the chat that named it, or the note linking it.
        val fromList = vm.backStack.getOrNull(vm.backStack.lastIndexOf(Route.Note(path)) - 1) == Route.Notes
        PageHeader(chrome, path.substringAfterLast('/'), leading = {
            IconButton(Lucide.ArrowLeft, stringResource(if (fromList) R.string.notes_back else R.string.back), vm::back, size = 36.dp, iconSize = 18.dp)
        })
        val side = sidePadding()
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).windowInsetsPadding(WindowInsets.navigationBars)
                .padding(start = side, end = side, top = 8.dp, bottom = 64.dp),
        ) {
            val note = state.note
            when {
                note != null -> NoteBody(note, Modifier.rise(path)) { vm.openNote(it) }
                state.missing -> Column(Modifier.fillMaxWidth().padding(vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Icon(Lucide.FileText, size = 32.dp, tint = colors.fgSubtle)
                    T(stringResource(R.string.note_not_found), style = Text.sm, color = colors.fgSubtle)
                    Chip({ vm.navigate(Route.Notes) }, Modifier.border(1.dp, colors.border, CircleShape)) {
                        Icon(Lucide.ArrowLeft, size = 16.dp)
                        T(stringResource(R.string.notes_back))
                    }
                }
                state.error != null -> T(stringResource(R.string.note_error, state.error ?: ""), style = Text.sm, color = colors.danger)
                else -> Box(Modifier.fillMaxWidth().padding(vertical = 48.dp), contentAlignment = Alignment.Center) { Orb(size = 32.dp, active = true) }
            }
        }
    }
}

@Composable
private fun NoteBody(note: Note, modifier: Modifier, onOpen: (String) -> Unit) {
    val colors = AssistantTheme.colors
    Column(modifier) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (note.folder.isNotEmpty()) {
                T(note.folder, Modifier.weight(1f, fill = false), style = Text.xs, color = colors.fgSubtle, truncate = true)
                T("·", style = Text.xs, color = colors.fgSubtle)
            }
            T(stringResource(R.string.note_edited, timeText(note.modified)), style = Text.xs, color = colors.fgSubtle, maxLines = 1)
        }
        Spacer(Modifier.height(4.dp))
        // Full width, like the web's block `h1`: the gradient spans the column, not just the text.
        T(
            note.title,
            Modifier.fillMaxWidth(),
            style = textStyle(1.75f, 1.25f, weight = 700).copy(letterSpacing = (-0.025).em, brush = colors.grad()),
        )
        if (note.properties.isNotEmpty()) {
            Spacer(Modifier.height(16.dp))
            Properties(note.properties)
        }
        Spacer(Modifier.height(20.dp))
        Markdown(note.body, color = colors.fg)
        if (note.backlinks.isNotEmpty()) {
            Spacer(Modifier.height(40.dp))
            Backlinks(note.backlinks, onOpen)
        }
    }
}

/** Frontmatter as Obsidian's properties: names on the left, tags and aliases as pills. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Properties(properties: List<NoteProperty>) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(12.dp)
    // The names' column is as wide as the widest name, like the web's `max-content` grid track.
    val keyWidth = (properties.maxOf { it.key.length } * 7.6f + 4).coerceAtMost(140f).dp
    Column(
        Modifier.fillMaxWidth().clip(shape).background(colors.surface.fade(60f)).border(1.dp, colors.border, shape).padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        for (property in properties) {
            Row {
                T(property.key, Modifier.width(keyWidth), style = Text.sm, color = colors.fgSubtle, truncate = true)
                Spacer(Modifier.width(16.dp))
                if (property.key == "tags" || property.key == "aliases") {
                    FlowRow(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        for (value in property.values) {
                            T(
                                if (property.key == "tags") "#$value" else value,
                                Modifier.clip(CircleShape).background(colors.accent2.fade(12f)).padding(horizontal = 9.dp, vertical = 1.dp),
                                style = textStyle(0.8125f),
                                color = colors.accent2,
                            )
                        }
                    }
                } else {
                    T(property.values.joinToString(", "), Modifier.weight(1f), style = Text.sm, color = colors.fgMuted)
                }
            }
        }
    }
}

@Composable
private fun Backlinks(backlinks: List<NoteSummary>, onOpen: (String) -> Unit) {
    val colors = AssistantTheme.colors
    Column {
        Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border))
        Spacer(Modifier.height(16.dp))
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(Lucide.Link2, size = 14.dp, tint = colors.fgSubtle)
            T(stringResource(R.string.note_backlinks).uppercase(), style = textStyle(0.6875f, weight = 600, letterSpacing = 0.025f), color = colors.fgSubtle)
        }
        Spacer(Modifier.height(8.dp))
        for (link in backlinks) {
            val interaction = remember { MutableInteractionSource() }
            val pressed by interaction.collectIsPressedAsState()
            val bg by animateColorAsState(if (pressed) colors.surface2 else Color.Transparent, tween(150), label = "backlink")
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(bg)
                    .clickable(interaction, indication = null) { onOpen(link.path) }.padding(horizontal = 8.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(Lucide.FileText, size = 14.dp, tint = colors.fgSubtle)
                T(link.title, style = Text.sm, color = if (pressed) colors.fg else colors.fgMuted, truncate = true)
                if (link.folder.isNotEmpty()) T(link.folder, style = Text.xs, color = colors.fgSubtle, truncate = true)
            }
        }
    }
}
