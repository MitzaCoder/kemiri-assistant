package dev.kemiri.assistant.dev

import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.data.WireJson
import dev.kemiri.assistant.ui.components.Aurora
import dev.kemiri.assistant.ui.components.Chip
import dev.kemiri.assistant.ui.components.LocalOverlays
import dev.kemiri.assistant.ui.components.OverlayHost
import dev.kemiri.assistant.ui.components.Overlays
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.markdown.Markdown
import dev.kemiri.assistant.ui.theme.WithAssistantTheme
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.widgets.W
import dev.kemiri.assistant.ui.widgets.Widgets
import dev.kemiri.assistant.ui.widgets.weather.SkyIcon
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject

/**
 * Debug-only pages mirroring the web's `/dev` routes: the markdown kitchen
 * sink (replayable as a stream) and every widget card, with the same data.
 *
 *   adb shell am start -n dev.kemiri.assistant/.dev.DevActivity --es page widgets --es set trains
 */
class DevActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val sample = assets.open("dev/sample.md").reader().use { it.readText() }
        val sets = WireJson.parseToJsonElement(assets.open("dev/widgets.json").reader().use { it.readText() }).jsonObject
            .mapValues { (_, v) -> v.jsonArray.map { it.jsonObject } }
        val startPage = intent.getStringExtra("page") ?: "markdown"
        val startSet = intent.getStringExtra("set") ?: "captured"
        val startCollapsed = intent.getBooleanExtra("collapsed", true)
        setContent {
            WithAssistantTheme {
                val overlays = remember { Overlays() }
                androidx.compose.runtime.CompositionLocalProvider(LocalOverlays provides overlays) {
                    Box(Modifier.fillMaxSize().background(AssistantTheme.colors.bg)) {
                        Aurora(Modifier.fillMaxSize())
                        var page by rememberSaveable { mutableStateOf(startPage) }
                        Column(Modifier.safeDrawingPadding()) {
                            FlowRow(Modifier.padding(16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                for (name in listOf("markdown", "widgets")) Toggle(name, page == name) { page = name }
                            }
                            if (page == "markdown") MarkdownPage(sample) else WidgetsPage(sets, startSet, startCollapsed)
                        }
                        OverlayHost(overlays)
                    }
                }
            }
        }
    }
}

@Composable
private fun Toggle(label: String, on: Boolean, onClick: () -> Unit) {
    val colors = AssistantTheme.colors
    Chip(onClick, Modifier.border(1.dp, colors.border, RoundedCornerShape(50)), background = if (on) colors.surface2 else Color.Transparent) { T(label) }
}

@Composable
private fun MarkdownPage(sample: String) {
    var source by remember { mutableStateOf(sample) }
    var streaming by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    LazyColumn(contentPadding = PaddingValues(16.dp)) {
        item {
            Chip(
                onClick = {
                    scope.launch {
                        streaming = true
                        var i = 0
                        while (i < sample.length) {
                            i += 2 + (0..9).random()
                            source = sample.take(i)
                            delay(12)
                        }
                        streaming = false
                    }
                },
                enabled = !streaming,
                modifier = Modifier.padding(bottom = 24.dp),
            ) { T(if (streaming) "Streaming…" else "Replay as stream") }
        }
        item { Markdown(source, streaming = streaming) }
    }
}

private val SKIES = listOf("clear", "partly", "cloudy", "overcast", "fog", "drizzle", "rain", "showers", "sleet", "snow", "storm", "")

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WidgetsPage(sets: Map<String, List<JsonObject>>, startSet: String, startCollapsed: Boolean) {
    var set by rememberSaveable { mutableStateOf(startSet) }
    var collapsed by rememberSaveable { mutableStateOf(startCollapsed) }
    var single by rememberSaveable { mutableStateOf(false) }
    val colors = AssistantTheme.colors
    LazyColumn(contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 32.dp)) {
        item {
            FlowRow(Modifier.padding(bottom = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (name in listOf("captured", "synthetic", "scenes", "trains")) Toggle(name, set == name) { set = name }
                Toggle("collapsed", collapsed) { collapsed = !collapsed }
                Toggle("one per call", single) { single = !single }
            }
        }
        item {
            val shape = RoundedCornerShape(24.dp)
            // grid-cols-6: every sky, day and night.
            Column(
                Modifier.fillMaxWidth().padding(bottom = 24.dp).clip(shape).background(colors.surface).border(1.dp, colors.border, shape).padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                SKIES.flatMap { sky -> listOf(sky to true, sky to false) }.chunked(6).forEach { row ->
                    androidx.compose.foundation.layout.Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        for ((sky, day) in row) {
                            Box(
                                Modifier.weight(1f).clip(RoundedCornerShape(16.dp)).background(if (day) Color.Transparent else Color(0xFF1E293B)).padding(4.dp),
                                contentAlignment = Alignment.Center,
                            ) { SkyIcon(sky, day, 44.dp) }
                        }
                    }
                }
            }
        }
        val widgets: List<W> = sets[set] ?: emptyList()
        // Remounted on change: `collapsed` only sets the starting state.
        if (single) {
            widgets.forEachIndexed { i, w -> item(key = "$set$collapsed$i") { Widgets(listOf(w), collapsed) } }
        } else item(key = "$set$collapsed") { key(set, collapsed) { Widgets(widgets, collapsed) } }
    }
}
