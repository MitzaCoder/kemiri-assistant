package dev.kemiri.assistant.ui.settings

import dev.kemiri.assistant.ui.LocalAssistantName
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.WireJson
import dev.kemiri.assistant.offline.Outcome
import dev.kemiri.assistant.offline.SettingsChange
import dev.kemiri.assistant.offline.changeId
import dev.kemiri.assistant.offline.orThrow
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import dev.kemiri.assistant.data.ModelInfo
import dev.kemiri.assistant.data.ModelRef
import dev.kemiri.assistant.data.ModelRuns
import dev.kemiri.assistant.data.ModelUse
import dev.kemiri.assistant.data.ModelUseInfo
import dev.kemiri.assistant.data.ServerSettings
import dev.kemiri.assistant.data.ThinkingLevel
import dev.kemiri.assistant.ui.AppViewModel
import dev.kemiri.assistant.ui.chat.EffortPicker
import dev.kemiri.assistant.ui.chat.Follow
import dev.kemiri.assistant.ui.chat.ModelPicker
import dev.kemiri.assistant.ui.components.Orb
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import kotlinx.coroutines.launch

/** The level of [levels] closest to [level], higher first, as the server fits it (pi's `clampThinkingLevel`). */
internal fun fitLevel(levels: List<ThinkingLevel>, level: ThinkingLevel): ThinkingLevel {
    if (levels.isEmpty() || level in levels) return level
    val order = ThinkingLevel.entries
    val at = order.indexOf(level)
    return order.drop(at).firstOrNull { it in levels } ?: order.take(at).lastOrNull { it in levels } ?: levels.first()
}

/** The efforts a part can pick on a model: its own, and `off` where the part switches thinking off itself. */
internal fun levelsFor(use: ModelUse, levels: List<ThinkingLevel>): List<ThinkingLevel> =
    if (use.switchesThinkingOff && levels.isNotEmpty() && ThinkingLevel.Off !in levels) listOf(ThinkingLevel.Off) + levels else levels

/**
 * The settings as they will be once a part's choice is saved, near enough
 * to show meanwhile: [model] and [level] are what changes, `null` inside
 * following again; the server's answer replaces it.
 */
internal fun patched(
    settings: ServerSettings,
    use: ModelUse,
    model: Change<ModelRef>?,
    level: Change<ThinkingLevel>?,
    levelsOf: (ModelRef) -> List<ThinkingLevel>,
): ServerSettings {
    val before = settings.use(use) ?: ModelUseInfo(runs = ModelRuns(settings.defaultModel, settings.defaultThinkingLevel))
    val picked = if (model != null) model.value else before.model
    val effort = if (level != null) level.value?.wire else before.thinkingLevel
    val runs = picked ?: settings.defaultModel
    val wanted = ThinkingLevel.of(effort ?: use.defaultEffort?.wire ?: settings.defaultThinkingLevel)
    val info = ModelUseInfo(picked, effort, ModelRuns(runs, fitLevel(levelsFor(use, levelsOf(runs)), wanted).wire))
    return settings.copy(uses = settings.uses + (use.wire to info))
}

/** A change to one of a part's choices; a `null` value follows again. */
internal class Change<T>(val value: T?)

private val USES = listOf(
    Triple(ModelUse.Tasks, R.string.settings_use_tasks, R.string.settings_use_tasks_hint),
    Triple(ModelUse.Checkins, R.string.settings_use_checkins, R.string.settings_use_checkins_hint),
    Triple(ModelUse.Triage, R.string.settings_use_triage, R.string.settings_use_triage_hint),
    Triple(ModelUse.Drafts, R.string.settings_use_drafts, R.string.settings_use_drafts_hint),
    Triple(ModelUse.Guard, R.string.settings_use_guard, R.string.settings_use_guard_hint),
    Triple(ModelUse.Speech, R.string.settings_use_speech, R.string.settings_use_speech_hint),
    Triple(ModelUse.Subagents, R.string.settings_use_subagents, R.string.settings_use_subagents_hint),
)

/**
 * The Models tab (`ModelSettings.svelte`): the model and effort of new
 * chats, then those of the other parts that run a model, each following
 * the chats' until one is picked. Saved on the server as soon as picked.
 */
@Composable
internal fun ModelsSection(vm: AppViewModel, onSaved: () -> Unit) {
    val colors = AssistantTheme.colors
    val scope = rememberCoroutineScope()
    val catalog = vm.catalog
    // The catalog carries the settings it was loaded with; shown until the fresh ones come.
    var fresh by remember { mutableStateOf<ServerSettings?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    val saveFailed = stringResource(R.string.settings_save_failed)

    LaunchedEffect(catalog != null) {
        if (catalog != null) runCatching { vm.api.settings() }.onSuccess { fresh = it }
    }
    val current = fresh ?: catalog?.let { ServerSettings(it.defaultModel, it.defaultThinkingLevel, it.uses, it.assistantName) }
    val model = vm.findModel(current?.defaultModel)
    val levelsOf = { ref: ModelRef -> vm.findModel(ref)?.levels ?: emptyList() }

    /** Shows [optimistic] at once, saves with [request], and goes back should it fail. */
    fun save(optimistic: ServerSettings, request: suspend () -> ServerSettings) {
        val before = current ?: return
        fresh = optimistic
        error = null
        scope.launch {
            runCatching { request() }
                .onSuccess {
                    fresh = it
                    vm.applySettings(it)
                    onSaved()
                }
                .onFailure {
                    fresh = before
                    error = saveFailed.format(it.message ?: it.javaClass.simpleName)
                }
        }
    }

    val needsYou = stringResource(R.string.needs_you_toast)
    /** Sends a patch made on [before], offline too: shown as [optimistic] until the server has it. */
    suspend fun send(patch: JsonObject, base: JsonObject, optimistic: ServerSettings): ServerSettings =
        when (val o = vm.offline.submit(SettingsChange(changeId(), System.currentTimeMillis(), patch, base)).orThrow(needsYou)) {
            is Outcome.Sent -> o.result as ServerSettings
            else -> optimistic
        }

    fun saveChats(model: ModelRef? = null, level: ThinkingLevel? = null) {
        val before = current ?: return
        val optimistic = before.copy(defaultModel = model ?: before.defaultModel, defaultThinkingLevel = level?.wire ?: before.defaultThinkingLevel)
        val patch = buildJsonObject {
            if (model != null) put("defaultModel", WireJson.encodeToJsonElement(model))
            if (level != null) put("defaultThinkingLevel", level.wire)
        }
        val base = buildJsonObject {
            if (model != null) put("defaultModel", WireJson.encodeToJsonElement(before.defaultModel))
            if (level != null) put("defaultThinkingLevel", before.defaultThinkingLevel)
        }
        save(optimistic) { send(patch, base, optimistic) }
    }

    fun saveUse(use: ModelUse, model: Change<ModelRef>? = null, level: Change<ThinkingLevel>? = null) {
        val before = current ?: return
        val optimistic = patched(before, use, model, level, levelsOf)
        val was = before.use(use)
        fun choice(field: String, value: JsonElement) = buildJsonObject { putJsonObject("uses") { putJsonObject(use.wire) { put(field, value) } } }
        val (patch, base) = if (model != null) choice("model", model.value?.let { WireJson.encodeToJsonElement(it) } ?: JsonNull) to
            choice("model", was?.model?.let { WireJson.encodeToJsonElement(it) } ?: JsonNull)
        else choice("thinkingLevel", level?.value?.wire?.let(::JsonPrimitive) ?: JsonNull) to
            choice("thinkingLevel", was?.thinkingLevel?.let(::JsonPrimitive) ?: JsonNull)
        save(optimistic) { send(patch, base, optimistic) }
    }

    Heading(stringResource(R.string.settings_new_chats))
    Hint(stringResource(R.string.settings_new_chats_hint))
    Card {
        if (current == null) {
            Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                val offline = vm.catalogError
                if (offline != null) T(offline, style = Text.sm, color = colors.danger) else Orb(size = 28.dp, active = true)
            }
        } else {
            SettingRow(
                stringResource(R.string.settings_model),
                model?.let { "${it.provider}/${it.id}" },
                mono = true,
            ) {
                ModelPicker(catalog?.models ?: emptyList(), current.defaultModel, { saveChats(model = it.ref) }, alignEnd = true, below = true)
            }
            Divider()
            SettingRow(
                stringResource(R.string.settings_effort),
                stringResource(if (model?.reasoning == false) R.string.settings_effort_none else R.string.settings_effort_hint),
            ) {
                EffortPicker(model?.levels ?: emptyList(), ThinkingLevel.of(current.defaultThinkingLevel), { saveChats(level = it) }, alignEnd = true, below = true, labeled = true)
            }
        }
    }
    Footnote(stringResource(R.string.settings_stored, LocalAssistantName.current))

    if (current == null) return
    Heading(stringResource(R.string.settings_uses), Modifier.padding(top = 24.dp))
    Hint(stringResource(R.string.settings_uses_hint))
    Card {
        USES.forEachIndexed { i, (use, title, hint) ->
            if (i > 0) Divider()
            val info = current.use(use) ?: return@forEachIndexed
            UseRow(
                stringResource(title),
                stringResource(hint, LocalAssistantName.current),
                info,
                current,
                use,
                catalog?.models ?: emptyList(),
                vm.findModel(info.runs.model),
                onModel = { saveUse(use, model = Change(it)) },
                onLevel = { saveUse(use, level = Change(it)) },
            )
        }
    }
    error?.let { T(it, Modifier.padding(horizontal = 4.dp).padding(top = 4.dp), style = Text.sm, color = colors.danger) }
    Footnote(stringResource(R.string.settings_uses_stored, LocalAssistantName.current))
}

/** A part's row: what it is for, a warning if its model is gone, and its two pickers under it on phones. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun UseRow(
    title: String,
    hint: String,
    info: ModelUseInfo,
    settings: ServerSettings,
    use: ModelUse,
    models: List<ModelInfo>,
    runs: ModelInfo?,
    onModel: (ModelRef?) -> Unit,
    onLevel: (ThinkingLevel?) -> Unit,
) {
    val colors = AssistantTheme.colors
    val chats = stringResource(R.string.settings_use_chats)
    val fallbackEffort = use.defaultEffort
    FlowRow(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 12.dp, top = 10.dp, bottom = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.End),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f).widthIn(min = 224.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            T(title, style = Text.sm.copy(fontWeight = FontWeight.Medium), color = colors.fg)
            T(hint, style = Text.xs, color = colors.fgSubtle)
            val gone = info.model
            if (info.unavailable && gone != null) {
                Row(Modifier.padding(top = 2.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Icon(Lucide.TriangleAlert, Modifier.padding(top = 1.dp), size = 14.dp, tint = colors.warning)
                    T(stringResource(R.string.settings_use_unavailable, "${gone.provider}/${gone.id}"), style = Text.xs, color = colors.warning)
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            ModelPicker(
                models,
                info.model ?: info.runs.model,
                { onModel(it.ref) },
                alignEnd = true,
                below = true,
                follow = Follow(
                    chats,
                    settings.defaultModel,
                    info.model == null,
                ) { onModel(null) },
            )
            EffortPicker(
                levelsFor(use, runs?.levels ?: emptyList()),
                ThinkingLevel.of(info.runs.thinkingLevel),
                { onLevel(it) },
                alignEnd = true,
                below = true,
                labeled = true,
                follow = Follow(
                    if (fallbackEffort != null) stringResource(R.string.settings_use_default) else chats,
                    fitLevel(levelsFor(use, runs?.levels ?: emptyList()), fallbackEffort ?: ThinkingLevel.of(settings.defaultThinkingLevel)),
                    info.thinkingLevel == null,
                ) { onLevel(null) },
            )
        }
    }
}
