package dev.kemiri.assistant.ui.settings

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.ui.chat.Chrome
import dev.kemiri.assistant.ui.chat.PageHeader
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.windowWidthDp
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.textStyle
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * What `scripts/notices.mjs` generates into `assets/third-party-notices.json`:
 * the third-party libraries and bundled assets in the APK, grouped by license,
 * with the full license texts and the extra obligations some licenses add.
 * The repository's `THIRD-PARTY-NOTICES` has the same notices plus the web
 * app's own dependencies.
 */
@Serializable
data class Notices(
    val intro: String = "",
    val notes: List<Notice> = emptyList(),
    val licenses: List<Licence> = emptyList(),
    val sections: List<LicenceSection> = emptyList(),
) {
    fun licence(id: String): Licence? = licenses.firstOrNull { it.id == id }
}

@Serializable
data class Notice(val title: String, val text: String)

@Serializable
data class Licence(
    val id: String,
    val title: String,
    val url: String? = null,
    val text: String? = null,
)

@Serializable
data class LicenceSection(
    val title: String,
    val description: String = "",
    val groups: List<LicenceGroup> = emptyList(),
)

@Serializable
data class LicenceGroup(val license: String, val components: List<LicenceComponent> = emptyList())

@Serializable
data class LicenceComponent(val name: String, val version: String? = null, val notice: String? = null)

private val NoticesJson = Json { ignoreUnknownKeys = true }

/** The notices in [json], or null when it is not the file this app expects. */
fun readNotices(json: String): Notices? =
    runCatching { NoticesJson.decodeFromString<Notices>(json) }.getOrNull()

/**
 * Settings → Open-source licences: every third-party library and bundled asset
 * in the APK, each under its license, expanding to its components and the full
 * license text, with the obligations (LGPL, MPL, EPL, OFL, the GPL's Classpath
 * Exception) said in plain words first.
 */
@Composable
fun LicencesScreen(chrome: Chrome) {
    val colors = AssistantTheme.colors
    val context = LocalContext.current
    val notices = remember {
        runCatching {
            context.assets.open("third-party-notices.json").bufferedReader().use { it.readText() }
        }.getOrNull()?.let(::readNotices)
    }

    Column(Modifier.fillMaxSize()) {
        PageHeader(chrome, stringResource(R.string.settings_licences))
        if (notices == null) {
            T(
                stringResource(R.string.licences_unavailable),
                Modifier.padding(16.dp),
                style = Text.sm,
                color = colors.danger,
            )
            return@Column
        }
        val width = windowWidthDp()
        val side = ((width - 768) / 2).coerceAtLeast(0f).dp + if (width >= 640) 24.dp else 16.dp
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState())
                .windowInsetsPadding(WindowInsets.navigationBars)
                .padding(start = side, end = side, top = 8.dp, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            T(
                notices.intro,
                Modifier.padding(horizontal = 4.dp).padding(bottom = 8.dp),
                style = Text.sm,
                color = colors.fgMuted,
            )
            if (notices.notes.isNotEmpty()) {
                Heading(stringResource(R.string.licences_obligations))
                for (note in notices.notes) {
                    Expandable(note.title, null) {
                        T(
                            note.text,
                            Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
                            style = Text.sm,
                            color = colors.fgMuted,
                        )
                    }
                }
            }
            for (section in notices.sections) {
                Heading(section.title, Modifier.padding(top = 20.dp))
                if (section.description.isNotEmpty()) Hint(section.description)
                for (group in section.groups) {
                    val licence = notices.licence(group.license)
                    Expandable(
                        licence?.title ?: group.license,
                        pluralStringResource(
                            R.plurals.licences_components,
                            group.components.size,
                            group.components.size,
                        ),
                    ) {
                        for (component in group.components) ComponentRow(component)
                        if (licence != null) {
                            Divider()
                            licence.url?.let { url ->
                                T(
                                    url,
                                    Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
                                    style = Text.xs,
                                    color = colors.accent2,
                                )
                            }
                            licence.text?.let { text ->
                                T(
                                    text,
                                    Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
                                    style = textStyle(0.6875f, mono = true),
                                    color = colors.fgMuted,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

/** A card whose header opens and closes its body. */
@Composable
private fun Expandable(title: String, detail: String?, content: @Composable ColumnScope.() -> Unit) {
    val colors = AssistantTheme.colors
    var open by rememberSaveable(title) { mutableStateOf(false) }
    Card {
        Row(
            Modifier.fillMaxWidth().clickable { open = !open }
                .padding(start = 16.dp, end = 12.dp, top = 12.dp, bottom = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(Modifier.weight(1f)) {
                T(title, style = Text.sm.copy(fontWeight = FontWeight.Medium), color = colors.fg)
                if (detail != null) T(detail, style = Text.xs, color = colors.fgSubtle)
            }
            Icon(
                if (open) Lucide.ChevronUp else Lucide.ChevronDown,
                size = 16.dp,
                tint = colors.fgMuted,
            )
        }
        AnimatedVisibility(open) { Column(Modifier.fillMaxWidth(), content = content) }
    }
}

/** A library's name and version, with the copyright line it asks to keep. */
@Composable
private fun ComponentRow(component: LicenceComponent) {
    val colors = AssistantTheme.colors
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)) {
        T(
            if (component.version != null) "${component.name} ${component.version}" else component.name,
            style = Text.xs.copy(fontWeight = FontWeight.Medium),
            color = colors.fg,
        )
        component.notice?.let { T(it, style = textStyle(0.625f), color = colors.fgSubtle) }
    }
}
