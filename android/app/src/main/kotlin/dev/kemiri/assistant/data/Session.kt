package dev.kemiri.assistant.data

import android.content.Context
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.runBlocking

/**
 * Its own DataStore file, apart from the settings, so that the backup rules
 * (`res/xml/data_extraction_rules.xml`) can leave exactly this one out: a
 * restored phone must pair rather than carry a session that may be dead.
 */
private val Context.sessionStore by preferencesDataStore("session")

/** Where the app's pairing stands (`AUTH.md`). */
enum class SignIn {
    /** This phone is paired and the server has not refused the session. */
    In,

    /** No session: never paired, or signed out from Settings. */
    Out,

    /** The server refused the session (revoked, or it expired): pair this phone again. */
    Expired,
}

/**
 * This phone's session (`AUTH.md`): the token pairing exchanged for, kept in
 * DataStore and sent as `Authorization: Bearer` on every call
 * (`AssistantApi`). It is good for a year and slides with use, so the phone is
 * paired once.
 *
 * A `401` from one of the server's routes means it ended the session. Nothing
 * is dropped then: [expire] only asks for a pairing link, and what waited to
 * be sent keeps waiting (`OutboxDrainer`, `Offline.unreachable`).
 */
class Session(context: Context, private val scope: CoroutineScope) {
    private val store = context.applicationContext.sessionStore

    private object Keys {
        val token = stringPreferencesKey("token")
        val account = stringPreferencesKey("account")
        val expired = booleanPreferencesKey("expired")
    }

    private val values = store.data.stateIn(scope, SharingStarted.Eagerly, runBlocking { store.data.first() })

    /** The bearer token, read per request: the OkHttp interceptor asks on its own threads. */
    fun token(): String? = values.value[Keys.token]

    /** What this phone is paired with, as Settings shows it beside Sign out: the server's name. */
    val account: StateFlow<String?> =
        values.map { it[Keys.account] }.stateIn(scope, SharingStarted.Eagerly, values.value[Keys.account])

    val state: StateFlow<SignIn> =
        values.map(::stateOf).stateIn(scope, SharingStarted.Eagerly, stateOf(values.value))

    /** Remembers the session pairing just exchanged for (`pairDevice`). */
    suspend fun start(token: String, account: String) = store.edit {
        it[Keys.token] = token
        it[Keys.account] = account
        it[Keys.expired] = false
    }

    /** The server refused the session: the app asks for a pairing link again, keeping what waits. */
    suspend fun expire() = store.edit {
        if (it[Keys.token] != null) it[Keys.expired] = true
    }

    /** Signs this device out for good; the server's copy of the session ends with `signOut`. */
    suspend fun end() = store.edit {
        it.remove(Keys.token)
        it.remove(Keys.account)
        it.remove(Keys.expired)
    }

    private companion object {
        fun stateOf(values: Preferences): SignIn = when {
            values[Keys.token] == null -> SignIn.Out
            values[Keys.expired] == true -> SignIn.Expired
            else -> SignIn.In
        }
    }
}
