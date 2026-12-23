package dev.kemiri.assistant.ui.markdown

import android.annotation.SuppressLint
import android.graphics.Color as AndroidColor
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import dev.kemiri.assistant.ui.theme.AssistantTheme
import kotlinx.serialization.json.JsonPrimitive

/**
 * A Mermaid diagram, drawn by the same mermaid.js the web uses, in a small
 * transparent WebView sized to the diagram. Its theme variables are the
 * web's (`Mermaid.svelte`). [onFailed] is called if it does not render,
 * so the source can be shown instead.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun MermaidDiagram(code: String, onFailed: () -> Unit, modifier: Modifier = Modifier) {
    val colors = AssistantTheme.colors
    var height by remember { mutableIntStateOf(0) }
    var failed by remember(code) { mutableStateOf(false) }
    if (failed) return
    val html = remember(code, colors.dark) { page(code, colors.dark) }
    Box(modifier.fillMaxWidth().background(colors.bg)) {
        AndroidView(
            factory = { context ->
                WebView(context).apply {
                    setBackgroundColor(AndroidColor.TRANSPARENT)
                    settings.javaScriptEnabled = true
                    settings.allowFileAccess = false
                    // mermaid.js comes from the assets; a diagram must not fetch anything.
                    settings.blockNetworkLoads = true
                    isVerticalScrollBarEnabled = false
                    webViewClient = WebViewClient()
                    addJavascriptInterface(object {
                        @JavascriptInterface
                        fun done(h: Int) = post { height = h }

                        @JavascriptInterface
                        fun fail() = post { failed = true; onFailed() }
                    }, "KemiriAssistant")
                }
            },
            update = { view ->
                if (view.tag != html) {
                    view.tag = html
                    view.loadDataWithBaseURL("file:///android_asset/mermaid/", html, "text/html", "utf-8", null)
                }
            },
            modifier = Modifier.fillMaxWidth().height(if (height > 0) height.dp else 160.dp),
        )
    }
}

private fun page(code: String, dark: Boolean): String {
    val vars = if (dark) {
        """{darkMode:true,background:'#09090f',primaryColor:'#1e1b4b',primaryTextColor:'#ecebf5',primaryBorderColor:'#818cf8',secondaryColor:'#3b0f4a',secondaryBorderColor:'#e879f9',tertiaryColor:'#15141f',tertiaryBorderColor:'#22d3ee',lineColor:'#a78bfa',textColor:'#ecebf5',edgeLabelBackground:'#15141f'}"""
    } else {
        """{background:'#fbfaff',primaryColor:'#eef2ff',primaryTextColor:'#1a1830',primaryBorderColor:'#6366f1',secondaryColor:'#fae8ff',secondaryBorderColor:'#d946ef',tertiaryColor:'#ecfeff',tertiaryBorderColor:'#22d3ee',lineColor:'#8b5cf6',textColor:'#1a1830',edgeLabelBackground:'#fbfaff'}"""
    }
    return """<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;padding:0;background:transparent}#d{display:flex;justify-content:center;padding:16px}
#d svg{max-width:100%;height:auto}</style></head><body><div id="d"></div>
<script>window.onerror=function(){KemiriAssistant.fail();};</script>
<script src="mermaid.min.js"></script><script>
if(!window.mermaid)KemiriAssistant.fail();
mermaid.initialize({startOnLoad:false,securityLevel:'strict',theme:'base',fontFamily:'Inter, sans-serif',themeVariables:$vars});
mermaid.render('m',${JsonPrimitive(code)}).then(function(r){var d=document.getElementById('d');d.innerHTML=r.svg;
requestAnimationFrame(function(){KemiriAssistant.done(Math.ceil(d.getBoundingClientRect().height));});}).catch(function(){KemiriAssistant.fail();});
</script></body></html>"""
}
