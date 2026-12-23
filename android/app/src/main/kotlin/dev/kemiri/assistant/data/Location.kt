package dev.kemiri.assistant.data

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.location.LocationRequest
import android.os.CancellationSignal
import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlin.coroutines.resume

/** A GPS fix as messages carry it (`Location` in the server's `pi/location.ts`). */
@Serializable
data class Fix(
    val lat: Double,
    val lon: Double,
    val accuracy: Float? = null,
    val heading: Float? = null,
    val speed: Float? = null,
    /** When it was taken, in milliseconds since the epoch. */
    val at: Long,
)

/**
 * This device's position, sent with each message so skills can answer "near
 * me" (the web's `location.svelte.ts`). On unless turned off in Settings;
 * Android asks for permission with the first message. While the app is in
 * the foreground and permission is granted, the position is watched, so a
 * message rarely waits for a fix.
 */
class DeviceLocation(context: Context, private val settings: Settings, private val scope: CoroutineScope) {
    enum class State { Unsupported, Off, Ask, On, Blocked }

    private val context = context.applicationContext
    private val manager = context.getSystemService(LocationManager::class.java)
    private val executor = ContextCompat.getMainExecutor(context)
    private val listener = LocationListener { last = it }
    private var last: Location? = null
    private var watching = false
    private var foreground = false
    private var answer: CompletableDeferred<Boolean>? = null

    var state by mutableStateOf(State.Unsupported)
        private set

    /** Shows Android's permission dialog; set by the activity, which receives the answer. */
    var askPermission: (() -> Unit)? = null

    init {
        sync()
        scope.launch { settings.location.collect { sync() } }
        scope.launch { settings.locationDenied.collect { sync() } }
    }

    // Fused (Wi-Fi, cells, GPS) when the device has it, else what there is.
    private val provider: String?
        get() = listOf(LocationManager.FUSED_PROVIDER, LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
            .firstOrNull { manager?.hasProvider(it) == true }

    private fun granted() = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        .any { ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED }

    /** Brings the state and the watch in line with the setting, the permission and the app being seen. */
    fun sync() {
        state = when {
            manager == null || provider == null -> State.Unsupported
            !settings.location.value -> State.Off
            granted() -> State.On
            settings.locationDenied.value -> State.Blocked
            else -> State.Ask
        }
        val watch = state == State.On && foreground
        if (watch && !watching) startWatching()
        else if (!watch && watching) {
            manager?.removeUpdates(listener)
            watching = false
        }
    }

    @Suppress("MissingPermission") // granted() is checked by sync()
    private fun startWatching() {
        val provider = provider ?: return
        last = last ?: manager?.getLastKnownLocation(provider)
        val request = LocationRequest.Builder(10_000)
            .setMinUpdateIntervalMillis(5_000)
            .setQuality(LocationRequest.QUALITY_HIGH_ACCURACY)
            .build()
        manager?.requestLocationUpdates(provider, request, executor, listener)
        watching = true
    }

    fun onForeground(visible: Boolean) {
        foreground = visible
        sync()
    }

    /** The activity's permission result. */
    fun onPermission(granted: Boolean) {
        scope.launch {
            settings.setLocationDenied(!granted)
            settings.locationDenied.first { it == !granted }
            sync()
            answer?.complete(granted)
        }
    }

    private suspend fun ask(): Boolean {
        val request = askPermission ?: return false
        val pending = CompletableDeferred<Boolean>().also { answer = it }
        request()
        return withTimeoutOrNull(ASK_WAIT_MS) { pending.await() } ?: false
    }

    /** A fix for the message about to be sent; null when there is none to give. */
    suspend fun current(): Fix? {
        if (state == State.Ask && !ask()) return null
        if (state != State.On) return null
        last?.takeIf { it.ageMs() < FRESH_MS }?.let { return it.toFix() }
        val fresh = withTimeoutOrNull(WAIT_MS) { currentLocation() }
        if (fresh != null) last = fresh
        return last?.toFix()
    }

    @Suppress("MissingPermission")
    private suspend fun currentLocation(): Location? {
        val provider = provider ?: return null
        return suspendCancellableCoroutine { cont ->
            val cancel = CancellationSignal()
            cont.invokeOnCancellation { cancel.cancel() }
            manager?.getCurrentLocation(provider, cancel, executor) { cont.resume(it) } ?: cont.resume(null)
        }
    }

    /** Turns it on and asks for permission now, rather than with the next message. */
    fun enable() {
        scope.launch {
            settings.setLocation(true)
            settings.setLocationDenied(false)
            settings.location.first { it }
            settings.locationDenied.first { !it }
            sync()
            if (state == State.Ask) ask()
        }
    }

    fun disable() {
        last = null
        scope.launch { settings.setLocation(false) }
    }

    private fun Location.ageMs() = (SystemClock.elapsedRealtimeNanos() - elapsedRealtimeNanos) / 1_000_000

    private fun Location.toFix() = Fix(
        lat = latitude,
        lon = longitude,
        accuracy = if (hasAccuracy()) accuracy else null,
        heading = if (hasBearing()) bearing else null,
        speed = if (hasSpeed()) speed else null,
        at = time,
    )

    private companion object {
        /** A fix this recent goes with a message as is; older, a new one is asked for. */
        const val FRESH_MS = 60_000L
        /** What a message waits for a fix, and for the permission dialog. */
        const val WAIT_MS = 5_000L
        const val ASK_WAIT_MS = 30_000L
    }
}
