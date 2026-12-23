package dev.kemiri.assistant.offline

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import dev.kemiri.assistant.push.Fcm
import dev.kemiri.assistant.data.ApiException
import dev.kemiri.assistant.data.ArtifactOfflineSummary
import dev.kemiri.assistant.data.CheckinOverview
import dev.kemiri.assistant.data.AssistantApi
import dev.kemiri.assistant.data.ModelCatalog
import dev.kemiri.assistant.data.Note
import dev.kemiri.assistant.data.PhoneDevice
import dev.kemiri.assistant.data.PhoneNotification
import dev.kemiri.assistant.data.Reminder
import dev.kemiri.assistant.data.SessionSummary
import dev.kemiri.assistant.data.Settings
import dev.kemiri.assistant.data.TaskInfo
import dev.kemiri.assistant.data.TaskInput
import dev.kemiri.assistant.data.Ticket
import dev.kemiri.assistant.data.TriageState
import dev.kemiri.assistant.data.WireJson
import dev.kemiri.assistant.data.parseTickets
import dev.kemiri.assistant.phone.retryDelay
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import java.io.File
import java.io.IOException

/** The datasets the server keeps for devices (`DATASETS` in `web/src/lib/sync/types.ts`). */
val DATASETS = listOf("chats", "reminders", "tickets", "notifications", "checkins", "tasks", "notes", "settings", "artifacts")

/**
 * Out of reach: the network, the server restarting, or the session that has to be
 * signed in again (a 401 is not a refusal of what was sent, `AUTH.md`), so what
 * waits is kept.
 */
fun unreachable(e: Throwable): Boolean = when (e) {
    is ApiException -> e.status == 0 || e.status == 401 || e.status in 502..504
    is IOException -> true
    else -> false
}

/**
 * What the app shows, kept on the phone so it works offline (`docs/OFFLINE.md`),
 * and the sync that keeps it: every dataset whose version changed on the
 * server (`GET /api/sync`), the copies of the chats changed or opened in
 * the last month, and the media they and the tickets name. Screens read
 * the state here and only ask for a sync; online and offline, they show
 * the same.
 *
 * It syncs when the app starts or comes to the front, when the network
 * comes back, when the server nudges (a data message, [SyncJob]), every 15
 * minutes in the background, and when a screen asks.
 */
class Offline(private val context: Context, private val api: AssistantApi, private val settings: Settings, private val scope: CoroutineScope) {
    private var store = storeFor(settings.server.value)

    /** What the user did that the server has not heard of yet, and what waits for them to decide. */
    var queue by mutableStateOf(queueFor(store))
        private set
    private val sender = Sender(api)

    /** The artifacts, kept and shown offline (`docs/ARTIFACTS.md`). */
    var artifacts by mutableStateOf(artifactsFor(store))
        private set

    /** Dictation recorded offline, written out when the server is back. */
    var voice by mutableStateOf(VoiceNotes(File(store.dir, "voice")))
        private set

    // The copies as the server sent them; the screens see them with the queued changes done.
    private var keptChats by mutableStateOf<List<SessionSummary>?>(null)
    private var keptReminders by mutableStateOf<List<Reminder>?>(null)
    private var keptCheckins by mutableStateOf<CheckinOverview?>(null)
    private var keptTasks by mutableStateOf<List<TaskInfo>?>(null)
    private var keptCatalog by mutableStateOf<ModelCatalog?>(null)
    private var keptTriage by mutableStateOf<TriageState?>(null)

    val chats: List<SessionSummary>? by derivedStateOf { keptChats?.let { chatsWith(it, queue.changes) } }
    val reminders: List<Reminder>? by derivedStateOf { keptReminders?.let { remindersWith(it, queue.changes, notifications.orEmpty()) } }
    val checkins: CheckinOverview? by derivedStateOf { checkinsWith(keptCheckins, queue.changes) }
    val tasks: List<TaskInfo>? by derivedStateOf { keptTasks?.let { tasksWith(it, queue.changes) } }
    val catalog: ModelCatalog? by derivedStateOf { catalogWith(keptCatalog, queue.changes) }
    val triage: TriageState? by derivedStateOf { triageWith(keptTriage, queue.changes) }

    /** The reminders a change waits to be sent for, shown as not synced yet. */
    val pendingReminders: Set<Long> by derivedStateOf { pendingReminders(queue.changes) }

    /** What waits for the user: changes that met others made elsewhere, or that the server refused. */
    val needsYou: List<NeedsYou> get() = queue.state.needsYou

    /** The messages waiting to go to [chat]. */
    fun queued(chat: String): List<SendMessage> = queuedMessages(queue.changes, chat)

    var tickets by mutableStateOf<List<Ticket>>(emptyList())
        private set
    var notifications by mutableStateOf<List<PhoneNotification>?>(null)
        private set
    /** The phones that send them, as the dataset reports (`NotificationList.devices`). */
    var devices by mutableStateOf<List<PhoneDevice>>(emptyList())
        private set
    var notes by mutableStateOf<List<Note>?>(null)
        private set

    /** The chats with a copy here, by id. */
    var kept by mutableStateOf<Map<String, KeptChat>>(emptyMap())
        private set

    /** The replies read aloud that are kept here, by [speechKey]; they go with their chat. */
    var speech by mutableStateOf<Set<String>>(emptySet())
        private set

    /** When everything last came from the server. */
    var syncedAt by mutableStateOf<Long?>(null)
        private set

    /** The server answered the last time the app asked; true until it has asked. */
    var reachable by mutableStateOf(true)
        private set

    var syncing by mutableStateOf(false)
        private set

    /** Why the last sync failed; null once one works. */
    var error by mutableStateOf<String?>(null)
        private set

    /** The phone's copy has been read, so an empty list means none rather than not yet. */
    var loaded by mutableStateOf(false)
        private set

    /** Called with the tickets whenever they change once the copy is read, for their alarms. */
    var onTickets: (List<Ticket>) -> Unit = {}

    /** Called whenever the reminders change once the copy is read, for their alarms. */
    var onReminders: () -> Unit = {}

    private val ready = kotlinx.coroutines.CompletableDeferred<Unit>()

    /** Waits for the phone's copy to be read, as an alarm waking the app must before it looks. */
    suspend fun awaitLoaded() = ready.await()

    private val running = Mutex()
    @Volatile private var again = false
    private var retry: Job? = null
    private var failures = 0

    init {
        scope.launch { load() }
        // Another server is another store, as the view model starts over then.
        scope.launch {
            settings.server.drop(1).collect { server ->
                store = storeFor(server)
                queue = queueFor(store)
                voice = VoiceNotes(File(store.dir, "voice"))
                artifacts = artifactsFor(store)
                load()
                request()
            }
        }
        // The reminders' alarms follow what the user did offline too.
        scope.launch { snapshotFlow { reminders }.drop(1).collect { if (loaded) onReminders() } }
        context.getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = request()
        })
        registerNudges()
    }

    private fun queueFor(store: OfflineStore) = ChangeQueue(File(store.dir, "queue/queue.json"))

    private fun artifactsFor(store: OfflineStore) = Artifacts(ArtifactCache(File(store.dir, "artifacts")), api) { reachable }

    private fun storeFor(server: String): OfflineStore {
        val url = AssistantApi.normalize(server)
        val key = url?.let { "${it.host}-${it.port}" }?.replace(Regex("[^A-Za-z0-9.-]"), "_") ?: "default"
        return OfflineStore(File(context.filesDir, "offline/$key"))
    }

    /** Reads the phone's copy into the state; the tickets file from before the store comes over once. */
    private suspend fun load() {
        val store = store
        val read = withContext(Dispatchers.IO) {
            val legacy = File(context.filesDir, "tickets.json")
            if (store.dataset("tickets") == null && legacy.isFile) {
                runCatching { WireJson.parseToJsonElement(legacy.readText()) }.getOrNull()?.let {
                    // No version: the next sync fetches them again.
                    store.putDataset("tickets", KeptDataset("", it, 0))
                }
            }
            if (legacy.isFile && store.dataset("tickets") != null) legacy.delete()
            DATASETS.associateWith { store.dataset(it) } to (store.chats() to readSyncedAt(store))
        }
        speech = withContext(Dispatchers.IO) { store.speechKept() }
        val (datasets, rest) = read
        loaded = false
        keptChats = null; keptReminders = null; tickets = emptyList(); notifications = null; devices = emptyList(); keptCheckins = null
        keptTasks = null; notes = null; keptCatalog = null; keptTriage = null
        for ((name, kept) in datasets) if (kept != null) apply(name, kept.data)
        kept = rest.first
        syncedAt = rest.second
        loaded = true
        ready.complete(Unit)
        onTickets(tickets)
        onReminders()
    }

    private fun readSyncedAt(store: OfflineStore): Long? =
        runCatching { File(store.dir, "synced").readText().trim().toLong() }.getOrNull()

    private fun <T> list(data: JsonElement, key: String, serializer: KSerializer<T>): List<T>? =
        (data as? JsonObject)?.get(key)?.let { runCatching { WireJson.decodeFromJsonElement(ListSerializer(serializer), it) }.getOrNull() }

    /** Puts a dataset's data into the state. */
    private fun apply(name: String, data: JsonElement) {
        when (name) {
            "chats" -> list(data, "chats", SessionSummary.serializer())?.let { keptChats = it }
            "reminders" -> list(data, "reminders", Reminder.serializer())?.let { keptReminders = it }
            "tickets" -> {
                tickets = runCatching { parseTickets(data.toString()) }.getOrDefault(emptyList())
                if (loaded) onTickets(tickets)
            }
            "notifications" -> {
                list(data, "notifications", PhoneNotification.serializer())?.let { notifications = it }
                list(data, "devices", PhoneDevice.serializer())?.let { devices = it }
            }
            "checkins" -> runCatching { WireJson.decodeFromJsonElement(CheckinOverview.serializer(), data) }.getOrNull()?.let { keptCheckins = it }
            "tasks" -> list(data, "tasks", TaskInfo.serializer())?.let { keptTasks = it }
            "notes" -> list(data, "notes", Note.serializer())?.let { notes = it }
            "artifacts" -> list(data, "artifacts", ArtifactOfflineSummary.serializer())?.let { artifacts.putList(it) }
            "settings" -> (data as? JsonObject)?.let { o ->
                o["catalog"]?.let { runCatching { WireJson.decodeFromJsonElement(ModelCatalog.serializer(), it) }.getOrNull() }?.let { keptCatalog = it }
                o["triage"]?.let { runCatching { WireJson.decodeFromJsonElement(TriageState.serializer(), it) }.getOrNull() }?.let { keptTriage = it }
            }
        }
    }

    /** Syncs soon; asked while one runs, it runs again after. */
    fun request() {
        scope.launch { sync() }
    }

    /**
     * Brings everything in line with the server: the datasets that changed,
     * the chats to keep, the media they name. False when it could not.
     */
    suspend fun sync(): Boolean {
        if (!running.tryLock()) {
            again = true
            return false
        }
        var ok: Boolean
        try {
            do {
                again = false
                ok = syncOnce()
            } while (again && ok)
        } finally {
            running.unlock()
        }
        return ok
    }

    private suspend fun syncOnce(): Boolean {
        syncing = true
        try {
            // Send first, fetch after: on a train, a short window is enough to get what the user did out.
            flush()
            voice.transcribe(api, settings.voiceEngine.value) { queue.idOf(it) }
            val versions = api.syncVersions()
            for (name in DATASETS) {
                val known = withContext(Dispatchers.IO) { store.dataset(name) }
                if (known?.version != versions[name]) pull(name, known)
            }
            syncChats()
            syncMedia()
            artifacts.refresh()
            val now = System.currentTimeMillis()
            val store = store
            withContext(Dispatchers.IO) { File(store.dir, "synced").apply { parentFile?.mkdirs() }.writeText(now.toString()) }
            syncedAt = now
            reached(synced = true)
            return true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            failed(e)
            return false
        } finally {
            syncing = false
        }
    }

    /** The server answered; [synced] after a whole sync, whose error only another clears. */
    private fun reached(synced: Boolean = false) {
        reachable = true
        if (synced) error = null
        failures = 0
        retry?.cancel()
    }

    /** Asking failed: out of reach, it tries again later, sooner after a blip. */
    private fun failed(e: Throwable) {
        android.util.Log.w("Offline", "Sync failed", e)
        error = e.message ?: e.javaClass.simpleName
        if (!unreachable(e)) return
        reachable = false
        retry?.cancel()
        retry = scope.launch {
            delay(retryDelay(failures++))
            sync()
        }
    }

    /** Gets a dataset again if it changed since the phone's copy, as a screen asks when it opens or polls. */
    suspend fun pull(name: String): Boolean =
        runCatching { pull(name, withContext(Dispatchers.IO) { store.dataset(name) }) }
            .onSuccess { reached() }
            .onFailure { if (it is CancellationException) throw it else failed(it) }
            .isSuccess

    private suspend fun pull(name: String, known: KeptDataset?) {
        // Notifications and reminders come as what changed since the phone's version.
        val incremental = name == "notifications" || name == "reminders"
        val since = if (incremental) known?.version?.takeIf { it.isNotEmpty() } else null
        val body = api.dataset(name, known?.version?.takeIf { it.isNotEmpty() }, since) ?: return
        val payload = WireJson.parseToJsonElement(body).jsonObject
        val version = (payload["version"] as? JsonPrimitive)?.contentOrNull ?: return
        var data = payload["data"] ?: return
        if (name == "notifications") data = mergedNotifications(known?.data, data)
        if (name == "reminders") data = mergedReminders(known?.data, data)
        val store = store
        withContext(Dispatchers.IO) { store.putDataset(name, KeptDataset(version, data, System.currentTimeMillis())) }
        apply(name, data)
    }

    /** The phone's notifications with what changed; kept whole, as `full`. */
    private fun mergedNotifications(kept: JsonElement?, incoming: JsonElement): JsonElement {
        val serializer = ListSerializer(PhoneNotification.serializer())
        val o = incoming as? JsonObject ?: return incoming
        val full = (o["full"] as? JsonPrimitive)?.contentOrNull == "true"
        val before = kept?.let { list(it, "notifications", PhoneNotification.serializer()) } ?: emptyList()
        val coming = list(o, "notifications", PhoneNotification.serializer()) ?: emptyList()
        val merged = mergeNotifications(before, coming, full || kept == null, System.currentTimeMillis())
        return JsonObject(o + mapOf("full" to JsonPrimitive(true), "notifications" to WireJson.encodeToJsonElement(serializer, merged)))
    }

    /** The phone's reminders with what changed; kept whole, as `full`, with the 500-row cap. */
    private fun mergedReminders(kept: JsonElement?, incoming: JsonElement): JsonElement {
        val serializer = ListSerializer(Reminder.serializer())
        val o = incoming as? JsonObject ?: return incoming
        val full = (o["full"] as? JsonPrimitive)?.contentOrNull == "true"
        val before = kept?.let { list(it, "reminders", Reminder.serializer()) } ?: emptyList()
        val coming = list(o, "reminders", Reminder.serializer()) ?: emptyList()
        val deleted = (o["deleted"] as? JsonArray)
            ?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.toLongOrNull() } ?: emptyList()
        val merged = mergeReminders(before, coming, deleted, full || kept == null)
        return JsonObject(
            o + mapOf(
                "full" to JsonPrimitive(true),
                "deleted" to JsonArray(emptyList()),
                "reminders" to WireJson.encodeToJsonElement(serializer, merged),
            )
        )
    }

    /** Fetches the copies of the chats to keep that changed, and lets go of the others. */
    private suspend fun syncChats() {
        val list = chats ?: return
        val store = store
        val now = System.currentTimeMillis()
        val before = withContext(Dispatchers.IO) { store.chats() }
        val keep = chatsToKeep(list, before, now)
        for (id in chatsToFetch(list, keep, before)) fetchChat(id)
        withContext(Dispatchers.IO) {
            for (id in store.chats().keys - keep) store.dropChat(id)
        }
        kept = withContext(Dispatchers.IO) { store.chats() }
        speech = withContext(Dispatchers.IO) { store.speechKept() }
    }

    private suspend fun fetchChat(id: String) {
        val store = store
        val known = withContext(Dispatchers.IO) { store.chats()[id]?.takeIf { store.transcript(id) != null }?.revision }
        val body = api.transcript(id, known?.takeIf { it.isNotEmpty() }) ?: return
        val copy = WireJson.parseToJsonElement(body).jsonObject
        val revision = (copy["revision"] as? JsonPrimitive)?.contentOrNull ?: ""
        val media = mediaIn(copy).toList()
        withContext(Dispatchers.IO) { store.putTranscript(id, revision, body, media, System.currentTimeMillis()) }
        texts.remove(id)
    }

    /** Fetches the media the kept chats and the tickets name, tickets first, and deletes what nothing names. */
    private suspend fun syncMedia() {
        val store = store
        val wanted = LinkedHashSet<String>()
        for (t in tickets) mediaIn(t.card, wanted)
        withContext(Dispatchers.IO) {
            store.chats().entries.sortedByDescending { it.value.syncedAt }.forEach { wanted += it.value.media }
        }
        for (id in wanted) {
            if (withContext(Dispatchers.IO) { store.hasMedia(id) }) continue
            try {
                val bytes = api.mediaBytes(id)
                withContext(Dispatchers.IO) { store.putMedia(id, bytes) }
            } catch (e: ApiException) {
                // Gone from the server (its chat deleted meanwhile): nothing to keep.
                if (unreachable(e)) throw e
            }
        }
        withContext(Dispatchers.IO) { for (id in store.mediaIds() - wanted) store.dropMedia(id) }
    }

    /** A chat's copy on the phone, as the snapshot its event stream would start with; null when there is none. */
    suspend fun copyOf(id: String): JsonObject? = withContext(Dispatchers.IO) {
        store.transcript(id)?.let { runCatching { WireJson.parseToJsonElement(it).jsonObject }.getOrNull() }
    }

    /** The chat was opened: kept a month from now, and fetched if the phone has no copy. */
    fun opened(id: String) {
        val store = store
        scope.launch {
            withContext(Dispatchers.IO) { store.opened(id, System.currentTimeMillis()) }
            kept = withContext(Dispatchers.IO) { store.chats() }
            val listed = chats?.firstOrNull { it.id == id } ?: return@launch
            if (kept[id]?.revision != listed.revision) runCatching { fetchChat(id) }.onSuccess {
                kept = withContext(Dispatchers.IO) { store.chats() }
            }
        }
    }

    /** A chat deleted, here or elsewhere: its copy goes at once, not at the next sync. */
    fun forget(id: String) {
        val store = store
        keptChats = keptChats?.filterNot { it.id == id }
        scope.launch {
            withContext(Dispatchers.IO) { store.dropChat(id) }
            kept = withContext(Dispatchers.IO) { store.chats() }
            speech = withContext(Dispatchers.IO) { store.speechKept() }
        }
    }

    /** A reply read aloud, kept on the phone, or null when it is not. */
    fun speechFile(chat: String, turn: Long): File? = store.speechFile(chat, turn)?.takeIf { it.isFile }

    /** Keeps a reply read aloud, whole as the server kept it, until its chat goes. */
    suspend fun keepSpeech(chat: String, turn: Long, bytes: ByteArray) {
        val store = store
        withContext(Dispatchers.IO) { store.putSpeech(chat, turn, bytes) }
        speech = speech + speechKey(chat, turn)
    }

    /** A media file on the phone, or null when it is not kept. */
    fun mediaFile(id: String): File? = store.mediaFile(id)?.takeIf { it.isFile }

    /** A media file's bytes: the phone's copy, else the server's, kept until the next sync lets go of what nothing names. */
    suspend fun mediaBytes(id: String): ByteArray {
        val store = store
        withContext(Dispatchers.IO) { store.mediaFile(id)?.takeIf { it.isFile }?.readBytes() }?.let { return it }
        val bytes = api.mediaBytes(id)
        withContext(Dispatchers.IO) { store.putMedia(id, bytes) }
        return bytes
    }

    /** What each kept chat says, by id, for search: read once per copy. */
    private val texts = java.util.concurrent.ConcurrentHashMap<String, Pair<String, String>>()

    /** The chats whose name or copy has every word of [query] (see [searchChats]). */
    suspend fun search(query: String): List<ChatHit> = withContext(Dispatchers.Default) {
        val store = store
        val all = store.chats()
        val byId = HashMap<String, String>()
        for ((id, chat) in all) {
            val cached = texts[id]
            byId[id] = if (cached?.first == chat.revision) cached.second
            else (store.transcript(id)?.let(::searchText) ?: "").also { texts[id] = chat.revision to it }
        }
        searchChats(chats ?: emptyList(), byId, query)
    }

    /** Registers this install for the server's nudges (`/api/sync/devices`), when it has Firebase. */
    fun registerNudges(token: String? = null) {
        if (!Fcm.available(context)) return
        scope.launch {
            runCatching { api.registerSync(token ?: Fcm.token()) }
        }
    }

    /**
     * Signing out: the server stops nudging this phone. It registers again after
     * the next sign-in, as the tokens from before auth were deleted (AUTH.md).
     */
    suspend fun unregisterNudges() {
        if (!Fcm.available(context)) return
        runCatching { api.unregisterSync(Fcm.token()) }
    }

    /** How much the phone keeps, in bytes, for the settings. */
    suspend fun size(): Long = withContext(Dispatchers.IO) { store.size() }

    // ------------------------------------------------------------ changes

    /** Called when something waits for the user, to say so when the app is not on screen. */
    var onNeedsYou: (NeedsYou) -> Unit = {}

    /** A reminder made offline got the server's id, for the alarm that rang it under the phone's. */
    var onReminderMade: (local: Long, real: Long) -> Unit = { _, _ -> }

    /** Server errors (500s) in a row per change: after a few it waits for the user rather than blocking the rest. */
    private val serverErrors = HashMap<String, Int>()

    /**
     * Does what the user did: sends it at once when the server is in reach
     * and nothing waits before it, else queues it, shown as done, to go when
     * the network is back ([flush]). Online, a refusal comes back as before;
     * offline, it comes later, on [needsYou].
     */
    suspend fun submit(change: Change): Outcome {
        if (queue.changes.isNotEmpty() || !reachable) {
            queue.add(change)
            request()
            return Outcome.Queued
        }
        return when (val d = sender.deliver(change, queue)) {
            is Delivery.Ok -> {
                sent(change, d.result)
                reached()
                pullFor(change)
                Outcome.Sent(d.result)
            }
            is Delivery.Unreachable -> {
                queue.add(change)
                failed(d.error)
                Outcome.Queued
            }
            is Delivery.Refused -> {
                queue.remove(change)
                Outcome.Refused(d.message)
            }
            is Delivery.Conflict, is Delivery.Gone -> {
                park(change, d)
                Outcome.NeedsDecision
            }
        }
    }

    /**
     * Does something to a reminder ([reminder] null to set a new one), made
     * on it as the phone has it: at once, or when the network is back.
     */
    suspend fun remind(reminder: Reminder?, action: ReminderAction, text: String? = null, at: Long? = null, notifications: List<Long> = emptyList()): Outcome =
        submit(ReminderChange(changeId(), System.currentTimeMillis(), reminder?.id ?: localReminderId(), action, text, at, notifications, reminder?.editedAt?.takeIf { it > 0 }))

    /** Makes, changes, pauses or deletes a task, made on it as the phone has it: at once, or when the network is back. */
    suspend fun task(task: TaskInfo?, action: TaskAction, input: TaskInput? = null, enabled: Boolean? = null): Outcome =
        submit(TaskChange(changeId(), System.currentTimeMillis(), task?.id ?: localId(), action, input, enabled, task?.let(::inputOf)))

    /** Sends what waits, in order, until it is all out or the server is out of reach (which throws). */
    private suspend fun flush() {
        val pulls = mutableSetOf<String>()
        while (true) {
            val next = queue.changes.firstOrNull() ?: break
            when (val d = sender.deliver(next, queue)) {
                is Delivery.Ok -> {
                    serverErrors.remove(next.id)
                    queue.remove(next)
                    sent(next, d.result)
                    pulls += datasetsOf(next)
                }
                is Delivery.Unreachable -> {
                    val e = d.error
                    if (e is ApiException && e.status >= 500 && (serverErrors.merge(next.id, 1, Int::plus) ?: 0) >= 3) {
                        serverErrors.remove(next.id)
                        park(next, Delivery.Refused(e.message ?: "HTTP ${e.status}"))
                        continue
                    }
                    throw e
                }
                else -> park(next, d)
            }
        }
        // What the server made of them, before the versions say so.
        for (name in pulls) pull(name, withContext(Dispatchers.IO) { store.dataset(name) })
    }

    /** The server has [change]: what it made takes the place of what the phone made, and what follows moves on. */
    private fun sent(change: Change, result: Any?) {
        queue.remove(change)
        when (change) {
            is NewChat -> (result as? String)?.let { queue.resolve(change.chat, it) }
            is TaskChange -> if (change.action == TaskAction.Create) (result as? String)?.let { queue.resolve(change.task, it) }
            is ReminderChange -> (result as? Reminder)?.let { r ->
                if (change.action == ReminderAction.Create) {
                    queue.resolve(ChangeQueue.reminderKey(change.reminder), r.id.toString())
                    onReminderMade(change.reminder, r.id)
                }
                // Later changes to it were made on what this one left: its new edit.
                for (later in queue.changes.filterIsInstance<ReminderChange>())
                    if (later.reminder == r.id && later.base != null) queue.replace(later.copy(base = r.editedAt))
            }
            else -> {}
        }
    }

    private fun datasetsOf(change: Change): List<String> = when (change) {
        is NewChat, is SendMessage, is TagsChange, is DeleteChat, is ChatModel -> listOf("chats")
        is ReminderChange -> listOf("reminders")
        is TaskChange -> listOf("tasks")
        is SettingsChange, is TriageChange -> listOf("settings")
        is CheckinsChange -> listOf("checkins")
    }

    private fun pullFor(change: Change) {
        scope.launch { for (name in datasetsOf(change)) pull(name) }
    }

    /** [change] waits for the user: it met a change made elsewhere, or the server refused it. */
    private fun park(change: Change, d: Delivery) {
        val entry = when (d) {
            is Delivery.Conflict -> NeedsYou(change, NeedsYouKind.Conflict, d.message, d.current, d.fields, System.currentTimeMillis())
            is Delivery.Gone -> NeedsYou(change, NeedsYouKind.Gone, d.message, at = System.currentTimeMillis())
            is Delivery.Refused -> NeedsYou(change, NeedsYouKind.Refused, d.message, at = System.currentTimeMillis())
            else -> return
        }
        queue.park(entry)
        onNeedsYou(entry)
    }

    /**
     * The user keeps their change over the other: it goes again first, made
     * on the item as it is now (its conflict's `current`); a message whose
     * chat is gone goes to a new chat; one refused goes again as it was.
     */
    fun keepMine(entry: NeedsYou) {
        val again = rebased(entry)
        queue.settle(entry, dropImages = again.isEmpty())
        for (change in again.asReversed()) queue.first(change)
        request()
    }

    /** The user lets their change go: the phone shows what the server has. */
    fun letGo(entry: NeedsYou) {
        queue.settle(entry)
        pullFor(entry.change)
    }

    /** Whether [entry] can be kept: a change to something deleted elsewhere only when it can be made again. */
    fun canKeep(entry: NeedsYou): Boolean = rebased(entry).isNotEmpty()

    private fun rebased(entry: NeedsYou): List<Change> {
        val change = entry.change
        val current = entry.current as? JsonObject
        if (entry.kind == NeedsYouKind.Refused) return listOf(change)
        if (entry.kind == NeedsYouKind.Gone) return when (change) {
            // Its chat was deleted: a new one, with the default model.
            is SendMessage -> catalog?.let { c ->
                val chat = localId()
                listOf(NewChat(changeId(), change.madeAt, chat, c.defaultModel, c.defaultThinkingLevel), change.copy(id = changeId(), chat = chat))
            } ?: emptyList()
            is ReminderChange -> {
                val was = keptReminders?.firstOrNull { it.id == change.reminder }
                val text = change.text ?: was?.text
                val at = change.at ?: was?.at
                if (change.action == ReminderAction.Set && text != null && at != null)
                    listOf(ReminderChange(changeId(), change.madeAt, localReminderId(), ReminderAction.Create, text, at))
                else emptyList()
            }
            is TaskChange -> if (change.action == TaskAction.Save && change.input != null)
                listOf(TaskChange(changeId(), change.madeAt, localId(), TaskAction.Create, change.input))
            else emptyList()
            else -> emptyList()
        }
        fun JsonObject.str(key: String) = (this[key] as? JsonPrimitive)?.contentOrNull
        return listOfNotNull(when (change) {
            is ReminderChange -> change.copy(base = current?.let { (it["editedAt"] as? JsonPrimitive)?.contentOrNull?.toLongOrNull() } ?: change.base)
            is TaskChange -> change.copy(base = current?.let { runCatching { inputOf(WireJson.decodeFromJsonElement(TaskInfo.serializer(), it)) }.getOrNull() } ?: change.base)
            is DeleteChat -> change.copy(base = current?.str("revision") ?: change.base)
            is SettingsChange -> current?.let { change.copy(base = settingsBase(change.patch, it)) } ?: change
            is CheckinsChange -> (current?.get("settings") as? JsonObject)?.let { settings ->
                change.copy(base = JsonObject(change.patch.keys.associateWith { settings[it] ?: kotlinx.serialization.json.JsonNull }))
            } ?: change
            is TriageChange -> change.copy(base = (current?.get("enabled") as? JsonPrimitive)?.contentOrNull?.toBooleanStrictOrNull() ?: change.base)
            else -> change
        })
    }
}

/** What doing something came to. */
sealed interface Outcome {
    /** The server has it; [result] is what it made, when it made something. */
    data class Sent(val result: Any? = null) : Outcome
    /** Out of reach: it waits, shown as done, and goes when the network is back. */
    data object Queued : Outcome
    /** The server refused it, saying why. */
    data class Refused(val message: String) : Outcome
    /** It met a change made elsewhere: the user decides, on the list of what needs them. */
    data object NeedsDecision : Outcome
}

/** The settings a patch changes, as they are in [current] (`ServerSettings`), for a patch sent again over them. */
fun settingsBase(patch: JsonObject, current: JsonObject): JsonObject = buildJsonObject {
    for ((key, value) in patch) {
        if (key == "uses") {
            val uses = current["uses"] as? JsonObject
            put("uses", buildJsonObject {
                for ((use, choice) in value as? JsonObject ?: JsonObject(emptyMap())) {
                    val now = uses?.get(use) as? JsonObject
                    put(use, buildJsonObject {
                        for (field in (choice as? JsonObject)?.keys ?: emptySet()) put(field, now?.get(field) ?: kotlinx.serialization.json.JsonNull)
                    })
                }
            })
        } else put(key, current[key] ?: kotlinx.serialization.json.JsonNull)
    }
}

/** A refusal as an exception, and a change that waits for the user as one saying so, for screens that show failures that way. */
fun Outcome.orThrow(needsYou: String): Outcome = when (this) {
    is Outcome.Refused -> throw IllegalStateException(message)
    is Outcome.NeedsDecision -> throw IllegalStateException(needsYou)
    else -> this
}
