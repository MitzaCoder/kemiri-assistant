package dev.kemiri.assistant.data

import android.content.Context
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.floatPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import dev.kemiri.assistant.BuildConfig
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.encodeToString

private val Context.store by preferencesDataStore("settings")

/** What the app remembers on this device (the web keeps the same in localStorage). */
class Settings(context: Context, private val scope: CoroutineScope) {
    private val store = context.applicationContext.store

    private object Keys {
        val server = stringPreferencesKey("server")
        val voiceEngine = stringPreferencesKey("voice_engine")
        val notifications = booleanPreferencesKey("notifications")
        val pushToken = stringPreferencesKey("push_token")
        val location = booleanPreferencesKey("location")
        val locationDenied = booleanPreferencesKey("location_denied")
        val phoneNotifications = booleanPreferencesKey("phone_notifications")
        val deviceId = stringPreferencesKey("device_id")
        val chatFilter = stringPreferencesKey("chat_filter")
        val speechRate = floatPreferencesKey("speech_rate")
        val remindersSuggestionsOpen = booleanPreferencesKey("reminders_suggestions_open")
        val remindersUpcomingOpen = booleanPreferencesKey("reminders_upcoming_open")
        val remindersHistoryOpen = booleanPreferencesKey("reminders_history_open")
        val servers = stringPreferencesKey("servers")
        val activeServer = stringPreferencesKey("active_server")
    }

    /** The paired servers as stored: a JSON object of their ids to what pairing learned. */
    private val serversJson = MapSerializer(String.serializer(), PairedServer.serializer())

    private fun serversIn(values: Preferences): Map<String, PairedServer> =
        values[Keys.servers]?.let { runCatching { WireJson.decodeFromString(serversJson, it) }.getOrNull() } ?: emptyMap()

    private val initial: Preferences = runBlocking { store.data.first() }

    private fun <T> state(read: (Preferences) -> T): StateFlow<T> =
        store.data.map(read).stateIn(scope, SharingStarted.Eagerly, read(initial))

    /**
     * The address of the Kemiri Assistant server this phone paired with; the build's
     * default (empty if it names none) until one is paired. What the phone
     * keeps offline is kept per address, so this stays the address pairing
     * used even as the routes calls go to change.
     */
    val server: StateFlow<String> = state { it[Keys.server] ?: BuildConfig.DEFAULT_SERVER }

    /** Every server this phone paired with, by its id (`AUTH.md`). */
    private val servers: StateFlow<Map<String, PairedServer>> =
        store.data.map(::serversIn).stateIn(scope, SharingStarted.Eagerly, serversIn(initial))

    /** The server this phone uses now: the one pairing last took, with its id and routes. */
    val activeServer: StateFlow<PairedServer?> =
        combine(servers, store.data.map { it[Keys.activeServer] }) { all, id -> id?.let { all[it] } }
            .stateIn(scope, SharingStarted.Eagerly, initial[Keys.activeServer]?.let { serversIn(initial)[it] })

    /** The speech model for dictation (`src/lib/asr/engines.ts`). */
    val voiceEngine: StateFlow<String> = state { it[Keys.voiceEngine] ?: "canary" }

    /** The user turned notifications on here. */
    val notifications: StateFlow<Boolean> = state { it[Keys.notifications] ?: false }

    /** The FCM token last registered with the server, to unregister it later. */
    val pushToken: StateFlow<String?> = state { it[Keys.pushToken] }

    /** Send this device's position with messages; on until turned off. */
    val location: StateFlow<Boolean> = state { it[Keys.location] ?: true }

    /** Android refused the location permission, so asking again shows no dialog. */
    val locationDenied: StateFlow<Boolean> = state { it[Keys.locationDenied] ?: false }

    /** Send this phone's notifications to the server; off until turned on. */
    val phoneNotifications: StateFlow<Boolean> = state { it[Keys.phoneNotifications] ?: false }

    /** The tag the chat list is filtered by; all chats when unset. */
    val chatFilter: StateFlow<String?> = state { it[Keys.chatFilter] }

    /** How fast replies are read aloud (`SPEEDS` in speech/). */
    val speechRate: StateFlow<Float> = state { it[Keys.speechRate] ?: 1f }

    /** The Reminders page's sections: suggestions and upcoming open, history folded away. */
    val remindersSuggestionsOpen: StateFlow<Boolean> = state { it[Keys.remindersSuggestionsOpen] ?: true }
    val remindersUpcomingOpen: StateFlow<Boolean> = state { it[Keys.remindersUpcomingOpen] ?: true }
    val remindersHistoryOpen: StateFlow<Boolean> = state { it[Keys.remindersHistoryOpen] ?: false }

    /** A random id for this phone, made once, so the server keeps two phones' notifications apart. */
    suspend fun deviceId(): String {
        store.data.first()[Keys.deviceId]?.let { return it }
        var id = ""
        store.edit { id = it[Keys.deviceId] ?: java.util.UUID.randomUUID().toString().also { new -> it[Keys.deviceId] = new } }
        return id
    }

    suspend fun setServer(value: String) = store.edit { it[Keys.server] = value }

    /** Keeps what pairing learned of [server] — its id and routes — and makes it the one in use. */
    suspend fun setPaired(server: PairedServer) = store.edit {
        it[Keys.servers] = WireJson.encodeToString(serversJson, serversIn(it) + (server.id to server))
        it[Keys.activeServer] = server.id
    }
    suspend fun setVoiceEngine(value: String) = store.edit { it[Keys.voiceEngine] = value }
    suspend fun setNotifications(value: Boolean) = store.edit { it[Keys.notifications] = value }
    suspend fun setLocation(value: Boolean) = store.edit { it[Keys.location] = value }
    suspend fun setLocationDenied(value: Boolean) = store.edit { it[Keys.locationDenied] = value }
    suspend fun setPhoneNotifications(value: Boolean) = store.edit { it[Keys.phoneNotifications] = value }
    suspend fun setSpeechRate(value: Float) = store.edit { it[Keys.speechRate] = value }
    suspend fun setRemindersSuggestionsOpen(value: Boolean) = store.edit { it[Keys.remindersSuggestionsOpen] = value }
    suspend fun setRemindersUpcomingOpen(value: Boolean) = store.edit { it[Keys.remindersUpcomingOpen] = value }
    suspend fun setRemindersHistoryOpen(value: Boolean) = store.edit { it[Keys.remindersHistoryOpen] = value }
    suspend fun setChatFilter(value: String?) = store.edit {
        if (value == null) it.remove(Keys.chatFilter) else it[Keys.chatFilter] = value
    }
    suspend fun setPushToken(value: String?) = store.edit {
        if (value == null) it.remove(Keys.pushToken) else it[Keys.pushToken] = value
    }
}
