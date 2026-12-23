package dev.kemiri.assistant.ui

import android.util.Log
import dev.kemiri.assistant.BuildConfig
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Debug-only counters for the artifact viewer, logged once a second under
 * `AssistantArtifact`. A page that redraws or re-initialises many times a second
 * while the user does nothing shows up here as a large count; a healthy screen
 * leaves the idle counters at zero. Silent in release builds.
 *
 * To read it on a phone: `adb logcat -s AssistantArtifact`. Scroll an artifact
 * page and watch which counter rises — `drawer.offset` means the page's scroll
 * is still feeding the drawer, `recompose.*` means a composition loop,
 * `bridge.init`/`webview.reload` mean the WebView is being reloaded.
 */
object ArtifactDebug {
    private val counters = ConcurrentHashMap<String, AtomicLong>()
    private val running = AtomicBoolean(false)
    private val executor = Executors.newSingleThreadScheduledExecutor { runnable ->
        Thread(runnable, "kemiri-assistant-artifact-debug").apply { isDaemon = true }
    }

    /** Add one to [name]'s count, starting the once-a-second summary on first use. */
    fun count(name: String) {
        if (!BuildConfig.DEBUG) return
        counters.computeIfAbsent(name) { AtomicLong() }.incrementAndGet()
        if (running.compareAndSet(false, true)) {
            executor.scheduleAtFixedRate(
                {
                    val parts = counters.entries.mapNotNull { entry ->
                        val value = entry.value.getAndSet(0)
                        if (value > 0) "${entry.key}=$value" else null
                    }
                    if (parts.isNotEmpty()) Log.d("AssistantArtifact", parts.joinToString(" "))
                },
                1,
                1,
                TimeUnit.SECONDS,
            )
        }
    }
}
