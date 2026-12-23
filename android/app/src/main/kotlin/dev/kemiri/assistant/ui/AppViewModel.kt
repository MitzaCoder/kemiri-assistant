package dev.kemiri.assistant.ui

import dev.kemiri.assistant.offline.orThrow
import dev.kemiri.assistant.offline.SettingsChange
import dev.kemiri.assistant.data.DEFAULT_ASSISTANT_NAME
import android.app.Application
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import dev.kemiri.assistant.app
import dev.kemiri.assistant.data.ChatState
import dev.kemiri.assistant.data.ImageContent
import dev.kemiri.assistant.data.ModelCatalog
import dev.kemiri.assistant.data.ModelInfo
import dev.kemiri.assistant.data.ModelRef
import dev.kemiri.assistant.data.PairLink
import dev.kemiri.assistant.data.PairingException
import dev.kemiri.assistant.data.PairingProblem
import dev.kemiri.assistant.data.PendingPrompt
import dev.kemiri.assistant.data.Schedule
import dev.kemiri.assistant.data.ServerSettings
import dev.kemiri.assistant.data.SessionSummary
import dev.kemiri.assistant.data.SignIn
import dev.kemiri.assistant.data.ThinkingLevel
import dev.kemiri.assistant.data.deviceName
import dev.kemiri.assistant.data.pairDevice
import dev.kemiri.assistant.offline.DeleteChat
import dev.kemiri.assistant.offline.NewChat
import dev.kemiri.assistant.offline.Outcome
import dev.kemiri.assistant.offline.TagsChange
import dev.kemiri.assistant.offline.changeId
import dev.kemiri.assistant.offline.isLocal
import dev.kemiri.assistant.offline.suggestionsWaiting
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/** Where the app is: the start page, a chat, the tasks page, the notes and one of them, or the settings. */
sealed interface Route {
    data object Home : Route
    data class Chat(val id: String) : Route
    data object Tasks : Route
    data object Notes : Route
    data class Note(val path: String) : Route
    /** The phone's notifications; [highlight] shows one (a reminder's link to it). */
    data class PhoneNotifications(val highlight: Long? = null) : Route
    /** Every reminder; [highlight] shows one (a reminder's push). */
    data class Reminders(val highlight: Long? = null) : Route
    /** The train tickets; [open] shows that order's codes (the reminder before departure). */
    data class Tickets(val open: Long? = null) : Route
    /** Every artifact (the pages the assistant builds). */
    data object Artifacts : Route
    /** An artifact's page; [fromChat] is the chat it was opened from, for `ask`. */
    data class Artifact(val id: String, val fromChat: String? = null) : Route
    data class Settings(val section: SettingsSection = SettingsSection.General) : Route
    /** The third-party notices in the APK. */
    data object Licences : Route
}

/**
 * How pairing this phone with a server stands (`AUTH.md`), as the pairing
 * screen shows it: at rest, exchanging a link, or why the link did not work.
 */
sealed interface PairingState {
    data object Idle : PairingState
    data object Working : PairingState
    data class Failed(val problem: PairingProblem, val detail: String? = null) : PairingState
}

/** The settings page's tabs, as the web's (`/settings/<section>`). */
enum class SettingsSection(val path: String) {
    General("general"),
    Models("models"),
    Reminders("reminders"),
    Checkins("checkins"),
    Device("device");

    companion object {
        fun of(path: String?) = entries.firstOrNull { it.path == path } ?: General
    }
}

/**
 * App-wide state, the web's chat layout and `Shell`: the model catalog,
 * the chat list, the navigation stack, and the chats being watched.
 */
class AppViewModel(application: Application) : AndroidViewModel(application) {
    val api = application.app.api
    val settings = application.app.settings
    /** This phone's session: paired, never paired, or ended (`AUTH.md`). */
    val session = application.app.session
    /** How pairing stands, for the pairing screen. */
    var pairing by mutableStateOf<PairingState>(PairingState.Idle)
        private set
    /** What the phone keeps, which the screens show: online and offline alike. */
    val offline = application.app.offline

    private var fetched by mutableStateOf<ModelCatalog?>(null)
    /** The models: the server's, else the phone's copy. */
    val catalog: ModelCatalog? get() = fetched ?: offline.catalog
    // A later sync must beat the catalog fetched at startup, even without reopening the app.
    val assistantName: String get() = offline.catalog?.assistantName ?: fetched?.assistantName ?: DEFAULT_ASSISTANT_NAME
    var editingName by mutableStateOf<String?>(null)
        private set
    var nameError by mutableStateOf<String?>(null)
        private set
    private var nameJob: Job? = null
    private var nameBase = DEFAULT_ASSISTANT_NAME
    private var savingName = false

    /** Keep a pending save across navigation. Never cancel a request already sent. */
    fun editName(text: String, needsYou: String, onSaved: () -> Unit) {
        if (editingName == null) nameBase = assistantName
        editingName = text
        nameError = null
        if (savingName) return
        nameJob?.cancel()
        nameJob = viewModelScope.launch {
            delay(400)
            while (true) {
                val draft = editingName ?: return@launch
                val name = draft.ifEmpty { DEFAULT_ASSISTANT_NAME }
                if (!validName(name)) return@launch
                if (name == nameBase) {
                    editingName = null
                    return@launch
                }
                savingName = true
                try {
                    val patch = buildJsonObject { put("assistantName", name) }
                    val base = buildJsonObject { put("assistantName", nameBase) }
                    val change = SettingsChange(changeId(), System.currentTimeMillis(), patch, base)
                    val result = offline.submit(change).orThrow(needsYou)
                    if (result is Outcome.Sent) applySettings(result.result as ServerSettings)
                    nameBase = name
                    onSaved()
                    if (editingName == draft) editingName = null
                } catch (e: kotlinx.coroutines.CancellationException) {
                    throw e
                } catch (e: Exception) {
                    nameError = e.message ?: needsYou
                    nameBase = assistantName
                    return@launch
                } finally {
                    savingName = false
                }
            }
        }
    }

    /** Why the catalog could not be loaded (the server is unreachable, say). */
    var catalogError by mutableStateOf<String?>(null)
        private set
    /** Tags just saved, shown until the list has them. */
    private val savingTags = mutableStateMapOf<String, List<String>>()
    /** The chats, from the phone's copy of the list. */
    val sessions: List<SessionSummary>?
        get() = if (savingTags.isEmpty()) offline.chats else offline.chats?.map { s -> savingTags[s.id]?.let { s.copy(tags = it) } ?: s }
    /** Why the last chat could not be deleted, shown in the drawer. */
    var deleteError by mutableStateOf<String?>(null)
        private set
    /** Why a chat's tags could not be saved. */
    var tagsError by mutableStateOf<String?>(null)
        private set
    /** Suggestions waiting on the Reminders page, counted in the drawer. */
    val remindersToReview: Int get() = suggestionsWaiting(offline.reminders)

    /** The list of what needs the user is open (`NeedsYouSheet`). */
    var needsYouOpen by mutableStateOf(false)

    /** The screens, top last. The start page is always at the bottom. */
    val backStack = mutableStateListOf<Route>(Route.Home)

    // Model and effort for a chat that does not exist yet.
    var draftModel by mutableStateOf<ModelRef?>(null)
    var draftLevel by mutableStateOf(ThinkingLevel.Medium)

    private val handoffs = HashMap<String, PendingPrompt>()
    private val chats = LinkedHashMap<String, ChatState>()
    private var refreshing: Job? = null

    init {
        // The first look at the session loads the app; a new server means new everything.
        viewModelScope.launch {
            settings.server.drop(1).collect {
                nameJob?.cancel()
                editingName = null
                nameError = null
                chats.values.forEach { it.disconnect() }
                chats.clear()
                fetched = null
                draftModel = null
                backStack.clear()
                backStack.add(Route.Home)
                load()
            }
        }
        // Offline, the start page picks the model from the phone's copy.
        viewModelScope.launch {
            snapshotFlow { offline.catalog }.collect { copy ->
                if (copy == null) return@collect
                Schedule.configure(copy.timeZone)
                if (draftModel == null) pickDefaults(copy)
            }
        }
        // A session that ended, or a new sign-in, starts the app over: a chat's
        // event stream belongs to the session it was opened with. Signing in keeps
        // the screen a push opened, which the sign-in screen covered meanwhile.
        viewModelScope.launch {
            session.state.collect { state ->
                chats.values.forEach { it.disconnect() }
                chats.clear()
                if (state == SignIn.In) {
                    load()
                } else {
                    fetched = null
                    backStack.clear()
                    backStack.add(Route.Home)
                }
            }
        }
        // A chat started offline got the server's id: it is that chat from now on.
        viewModelScope.launch {
            snapshotFlow { offline.queue.state.ids }.collect { ids ->
                for ((local, real) in ids) {
                    if (!isLocal(local)) continue
                    chats.remove(local)?.disconnect()
                    val i = backStack.indexOf(Route.Chat(local))
                    if (i >= 0) backStack[i] = Route.Chat(real)
                }
            }
        }
    }

    private fun pickDefaults(catalog: ModelCatalog) {
        draftModel = catalog.defaultModel
        draftLevel = ThinkingLevel.of(catalog.defaultThinkingLevel)
    }

    var isolation by mutableStateOf<String?>(null)
        private set
    var changingIsolation by mutableStateOf(false)
        private set

    fun toolIsolation(enable: Boolean? = null) {
        if (changingIsolation) return
        viewModelScope.launch {
            changingIsolation = true
            try {
                runCatching { api.toolIsolation(enable) }
                    .onSuccess { isolation = it }
                    .onFailure { if (isolation != "off") isolation = "error" }
            } finally {
                changingIsolation = false
            }
        }
    }

    fun load() {
        viewModelScope.launch {
            catalogError = null
            runCatching { api.models() }
                .onSuccess {
                    fetched = it
                    // Schedules are read in the server's zone, not the phone's.
                    Schedule.configure(it.timeZone)
                    if (draftModel == null) pickDefaults(it)
                }
                .onFailure { catalogError = it.message ?: it.javaClass.simpleName }
            refreshSessions()
        }
    }

    /**
     * Pairs this phone with the server a link names (`AUTH.md`), from the
     * phone's camera reading the QR code or from a pasted link: the server's
     * description is checked against the link's id before the one-use token
     * goes to it, and the session it answers with is this phone's from then on.
     *
     * A session this phone had ends on the server first, and pairing another
     * server starts the app over on it: its copy of everything is kept by
     * address, and what waited offline goes with the new session.
     */
    fun pair(link: PairLink) {
        if (pairing == PairingState.Working) return
        pairing = PairingState.Working
        viewModelScope.launch {
            try {
                val paired = pairDevice(api, link, deviceName())
                if (session.state.value == SignIn.In) runCatching { api.signOut() }
                // The address first: what the phone keeps lives by it and starts over
                // when it changes. Then the routes calls go to, and the session.
                settings.setServer(paired.route.toString().trimEnd('/'))
                settings.setPaired(paired.server)
                session.start(paired.token, paired.server.name.ifBlank { paired.route.host })
                getApplication<Application>().app.signedIn()
                pairing = PairingState.Idle
            } catch (e: PairingException) {
                pairing = PairingState.Failed(e.problem, e.message)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                pairing = PairingState.Failed(PairingProblem.Unreachable, e.message ?: e.javaClass.simpleName)
            }
        }
    }

    /**
     * Leaves the pairing screen without pairing: a link came while this phone
     * was paired already, and the session it had is still good. Without a
     * session there is no way on but a link.
     */
    fun leavePairing() {
        if (session.state.value == SignIn.In) pairing = PairingState.Idle
    }

    /** Gets the chat list again if it changed; calls in quick succession fold into one. */
    fun refreshSessions() {
        refreshing?.cancel()
        refreshing = viewModelScope.launch {
            delay(150)
            offline.pull("chats")
            refreshReminders()
        }
    }

    /** Gets the reminders again if they changed, for the suggestions the drawer counts. */
    fun refreshReminders() {
        viewModelScope.launch { offline.pull("reminders") }
    }

    /** New defaults from the settings page; the start page picks them up, as the web's does when shown again. */
    fun applySettings(saved: ServerSettings) {
        fetched = catalog?.copy(defaultModel = saved.defaultModel, defaultThinkingLevel = saved.defaultThinkingLevel, uses = saved.uses, assistantName = saved.assistantName)
        draftModel = saved.defaultModel
        draftLevel = ThinkingLevel.of(saved.defaultThinkingLevel)
        viewModelScope.launch { offline.pull("settings") }
    }

    fun findModel(ref: ModelRef?): ModelInfo? = catalog?.models?.firstOrNull { it.provider == ref?.provider && it.id == ref?.id }

    /** The chat's live state, kept for the few most recent chats so going back is instant; offline, the phone's copy. */
    fun chat(id: String): ChatState = chats.getOrPut(id) {
        if (!isLocal(id)) offline.opened(id)
        ChatState(id, api, viewModelScope, copy = { offline.copyOf(id) }).also { state ->
            state.pendingPrompt = handoffs.remove(id)
            // Started offline: the model it will be made with.
            offline.queue.changes.filterIsInstance<NewChat>().firstOrNull { it.chat == id }?.let { new ->
                state.assume(new.model, ThinkingLevel.of(new.level), findModel(new.model)?.levels)
            }
            state.onSettled = ::refreshSessions
            state.onDeleted = { forget(id) }
            while (chats.size >= 3) {
                val oldest = chats.keys.first()
                chats.remove(oldest)?.disconnect()
            }
        }
    }

    /** Replaces a chat's tags, showing them in the list at once; offline, they go when the network is back. */
    fun setTags(id: String, tags: List<String>) {
        tagsError = null
        val base = sessions?.firstOrNull { it.id == id }?.tags ?: emptyList()
        savingTags[id] = tags.sorted()
        viewModelScope.launch {
            val outcome = offline.submit(TagsChange(changeId(), System.currentTimeMillis(), id, tags, base))
            if (outcome is Outcome.Refused) tagsError = outcome.message
            savingTags.remove(id)
        }
    }

    /** Deletes a chat for good; the server tells whoever else has it open. Offline, it goes when the network is back. */
    fun deleteChat(id: String) {
        deleteError = null
        if (isLocal(id)) {
            // Never reached the server: nothing to tell it.
            offline.queue.dropChat(id)
            forget(id)
            return
        }
        val base = sessions?.firstOrNull { it.id == id }?.revision ?: ""
        viewModelScope.launch {
            when (val outcome = offline.submit(DeleteChat(changeId(), System.currentTimeMillis(), id, base))) {
                is Outcome.Sent -> forget(id)
                is Outcome.Queued -> forgetHere(id)
                is Outcome.Refused -> deleteError = outcome.message
                is Outcome.NeedsDecision -> {}
            }
        }
    }

    /** A deleted chat: drops its state, copy and notification, and leaves it if it is open. */
    private fun forget(id: String) {
        forgetHere(id)
        offline.forget(id)
        refreshSessions()
    }

    /** Leaves a chat deleted offline; the list hides it until the server has the deletion. */
    private fun forgetHere(id: String) {
        chats.remove(id)?.disconnect()
        getApplication<Application>().app.push.clearChat(id)
        if (backStack.lastOrNull() == Route.Chat(id)) navigate(Route.Home)
    }

    /** The first prompt of a chat started on the start page, shown until the server echoes it. */
    fun handoff(id: String, text: String, images: List<ImageContent>) {
        handoffs[id] = PendingPrompt(text, images)
    }

    /** Reports whether this viewer looks at the chat, and in which language; the server notifies only when nobody does. */
    fun attend(id: String, viewer: String, attending: Boolean) {
        val locale = currentLocale()
        viewModelScope.launch { runCatching { api.attention(id, viewer, attending, locale) } }
    }

    fun navigate(route: Route) {
        if (backStack.lastOrNull() == route) return
        backStack.clear()
        backStack.add(Route.Home)
        if (route != Route.Home) backStack.add(route)
    }

    /** Opens a screen over the current one, so back returns there: a reminder's notification or chat. */
    fun push(route: Route) {
        if (backStack.lastOrNull() != route) backStack.add(route)
    }

    /** Opens a note over the current screen (the list, a chat, another note), so back returns there. */
    fun openNote(path: String) {
        val route = Route.Note(path)
        if (backStack.lastOrNull() != route) backStack.add(route)
    }

    // ------------------------------------------------------------ artifacts

    /** The artifacts, kept and shown offline (`docs/ARTIFACTS.md`). */
    val artifacts get() = offline.artifacts

    fun refreshArtifacts() {
        viewModelScope.launch {
            offline.pull("artifacts")
            offline.artifacts.refresh()
        }
    }

    /** The text `ask` left for a chat's composer; taken once, when its screen opens. */
    private val drafts = HashMap<String, String>()

    fun takeDraft(chatId: String): String? = drafts.remove(chatId)

    /** `ask` from a page: its chat (the one it sits next to, else the newest that worked on it, else a new one) with the composer holding [text]. */
    fun askArtifact(id: String, title: String, fromChat: String?, text: String) {
        openArtifactChat(id, fromChat, "About the artifact \"$title\" (id \"$id\"; artifact_check or artifact_list gives its folder): $text")
    }

    /** Opens the artifact's chat, with [text] waiting in its composer. */
    fun openArtifactChat(id: String, fromChat: String?, text: String?) {
        viewModelScope.launch {
            val detail = offline.artifacts.detail(id)
            val chat = fromChat?.takeIf { !isLocal(it) }
                ?: detail?.chats?.firstOrNull()?.id
            if (chat != null) {
                if (text != null) drafts[chat] = text
                push(Route.Chat(chat))
                return@launch
            }
            val model = draftModel ?: catalog?.defaultModel ?: return@launch
            runCatching { api.createChat(model, draftLevel) }.onSuccess { newId ->
                if (text != null) drafts[newId] = text
                refreshSessions()
                push(Route.Chat(newId))
            }
        }
    }

    /** Approves hosts, the refresh or a link host (`POST /<id>/approvals`), then does [then]. */
    fun approveArtifact(id: String, connect: List<String> = emptyList(), refresh: Boolean = false, links: List<String> = emptyList(), then: (() -> Unit)? = null) {
        viewModelScope.launch {
            val body = buildJsonObject {
                if (connect.isNotEmpty()) put("connect", buildJsonArray { connect.forEach { host -> add(buildJsonObject { put("host", host); put("approved", true) }) } })
                if (refresh) put("refresh", true)
                links.firstOrNull()?.let { put("link", it) }
            }
            runCatching { offline.artifacts.approve(id, body) }
            then?.invoke()
        }
    }

    /** Hands a link to the browser, after its confirmation (`docs/ARTIFACTS.md`). */
    fun openLink(url: String) {
        val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return
        if (uri.scheme != "http" && uri.scheme != "https") return
        val intent = Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { getApplication<Application>().startActivity(intent) }
    }

    fun back() {
        if (backStack.size > 1) backStack.removeAt(backStack.lastIndex)
    }

    override fun onCleared() {
        chats.values.forEach { it.disconnect() }
    }
}

/** Same single word accepted by the settings API. */
internal fun validName(value: String) = value.matches(Regex("""\p{L}{1,24}"""))
