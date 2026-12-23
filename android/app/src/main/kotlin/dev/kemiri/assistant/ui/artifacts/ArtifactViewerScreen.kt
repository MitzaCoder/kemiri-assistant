package dev.kemiri.assistant.ui.artifacts

import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.app
import dev.kemiri.assistant.data.ArtifactDetail
import dev.kemiri.assistant.data.ArtifactRefresh
import dev.kemiri.assistant.data.awaitingApproval
import dev.kemiri.assistant.data.linkAllowed
import dev.kemiri.assistant.offline.Artifacts
import dev.kemiri.assistant.ui.ArtifactDebug
import dev.kemiri.assistant.ui.AppViewModel
import dev.kemiri.assistant.ui.chat.Chrome
import dev.kemiri.assistant.ui.chat.DialogButton
import dev.kemiri.assistant.ui.chat.ImageViewer
import dev.kemiri.assistant.ui.chat.PageHeader
import dev.kemiri.assistant.ui.components.IconButton
import dev.kemiri.assistant.ui.components.Overlay
import dev.kemiri.assistant.ui.components.PdfViewer
import dev.kemiri.assistant.ui.components.Scrim
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.theme.fade
import java.io.File
import java.net.URI
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * An artifact's page (`docs/ARTIFACTS.md`, "Android"): its title, what
 * awaits approval, a way to its chat, and the page in a WebView on the
 * local origin. The page's own links open only after a confirmation;
 * everything else goes through the bridge.
 */
@Composable
fun ArtifactViewerScreen(vm: AppViewModel, chrome: Chrome, id: String, fromChat: String?) {
    ArtifactDebug.count("recompose.viewer")
    val colors = AssistantTheme.colors
    val context = LocalContext.current
    val artifacts = vm.artifacts
    val detail = artifacts.detail(id)
    val summary = artifacts.list?.firstOrNull { it.id == id }
    val title = detail?.title ?: summary?.title ?: id
    val online = context.app.offline.reachable
    // The state header names this device, so a page's state events say who changed what.
    val device by produceState(initialValue = "android") { value = runCatching { vm.settings.deviceId() }.getOrDefault("android") }
    val scope = rememberCoroutineScope()

    LaunchedEffect(id) { vm.refreshArtifacts() }

    var showApprovals by rememberSaveable(id) { mutableStateOf(false) }
    var refusedHost by remember(id) { mutableStateOf<String?>(null) }
    var refusedRetry by remember(id) { mutableStateOf<(() -> Unit)?>(null) }
    var confirmLink by remember(id) { mutableStateOf<String?>(null) }
    // A `public/` file the page asked to open itself (a PDF, an image): shown in the app, no confirmation.
    var shownFile by remember(id) { mutableStateOf<ArtifactFile?>(null) }

    val hosts = (detail?.pending?.connect.orEmpty() + listOfNotNull(refusedHost)).distinct()

    Column(Modifier.fillMaxSize()) {
        PageHeader(
            chrome,
            title,
            actions = {
                IconButton(Lucide.MessageSquare, stringResource(R.string.artifact_open_chat), { vm.openArtifactChat(id, fromChat, null) }, size = 36.dp, iconSize = 18.dp)
                IconButton(Lucide.RotateCw, stringResource(R.string.refresh), { vm.refreshArtifacts() }, size = 36.dp, iconSize = 18.dp)
            },
        )
        if (detail?.awaitingApproval == true || hosts.isNotEmpty()) {
            ApprovalBanner(
                waiting = hosts.size,
                refresh = detail?.pending?.refresh == true,
                onReview = { showApprovals = true },
            )
        }
        detail?.let { artifact ->
            if (artifact.errors.isNotEmpty() || artifact.runtimeErrors.isNotEmpty()) {
                T(
                    stringResource(R.string.artifact_runtime_errors, artifact.errors.size + artifact.runtimeErrors.size),
                    Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 6.dp),
                    style = Text.xs,
                    color = colors.danger,
                )
            }
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            ArtifactWebView(
                id = id,
                title = title,
                buildId = detail?.build?.id ?: "",
                online = online,
                readOnly = !online,
                dark = colors.dark,
                artifacts = artifacts,
                api = vm.api,
                device = device,
                onAsk = { text -> vm.askArtifact(id, title, fromChat, text) },
                onOpen = { url ->
                    val own = artifactOwnPublicPath(url, id)
                    when {
                        own != null -> scope.launch {
                            val file = withContext(Dispatchers.IO) { loadArtifactPublic(context, artifacts, id, own) }
                            if (file == null) Toast.makeText(context, R.string.artifact_open_failed, Toast.LENGTH_SHORT).show() else shownFile = file
                        }
                        detail != null && hostOf(url).isNotEmpty() && detail.linkAllowed(hostOf(url)) -> vm.openLink(url)
                        else -> confirmLink = url
                    }
                },
                onNotApproved = { host, retry ->
                    refusedHost = host
                    refusedRetry = retry
                    showApprovals = true
                },
            )
        }
    }

    if (showApprovals && detail != null) {
        ArtifactApprovalsDialog(
            hosts = hosts,
            pendingRefresh = detail.pending.refresh,
            refresh = detail.refresh,
            onAllow = {
                val retry = refusedRetry
                vm.approveArtifact(id, connect = hosts, refresh = detail.pending.refresh) { retry?.invoke() }
                showApprovals = false
                refusedHost = null
                refusedRetry = null
            },
            onDismiss = {
                showApprovals = false
                refusedHost = null
                refusedRetry = null
            },
        )
    }

    confirmLink?.let { url ->
        val host = hostOf(url)
        ArtifactLinkDialog(
            url = url,
            host = host,
            onAlways = {
                if (host.isNotEmpty()) vm.approveArtifact(id, links = listOf(host))
                vm.openLink(url)
                confirmLink = null
            },
            onOpen = { vm.openLink(url); confirmLink = null },
            onDismiss = { confirmLink = null },
        )
    }

    when (val file = shownFile) {
        is ArtifactFile.Pdf -> PdfViewer(file.file, file.name) { shownFile = null }
        is ArtifactFile.Image -> ImageViewer(file.bitmap) { shownFile = null }
        null -> Unit
    }
}

/** A `public/` file shown in the app: a PDF from the phone's copy, or an image. */
private sealed interface ArtifactFile {
    data class Pdf(val file: File, val name: String) : ArtifactFile
    data class Image(val bitmap: ImageBitmap, val name: String) : ArtifactFile
}

/** Reads a `public/` file from the server (or the offline copy) and prepares it to show. */
private fun loadArtifactPublic(context: Context, artifacts: Artifacts, id: String, relative: String): ArtifactFile? {
    val path = "/api/apps/artifacts/$id/frame/public/$relative"
    val resource = artifacts.resource(path) ?: return null
    val name = Uri.decode(relative.substringAfterLast('/'))
    return when {
        mimeType(path, resource.contentType) == "application/pdf" || name.endsWith(".pdf", ignoreCase = true) -> {
            val file = File(context.cacheDir, "artifact-public").apply { mkdirs() }
                .resolve(name.replace(Regex("[^\\p{L}\\p{N}._ -]+"), "_").ifEmpty { "document.pdf" })
            file.writeBytes(resource.bytes)
            ArtifactFile.Pdf(file, name)
        }
        mimeType(path, resource.contentType).startsWith("image/") ->
            BitmapFactory.decodeByteArray(resource.bytes, 0, resource.bytes.size)?.asImageBitmap()?.let { ArtifactFile.Image(it, name) }
        else -> null
    }
}

/** The line under the header while hosts or the refresh await the user. */
@Composable
private fun ApprovalBanner(waiting: Int, refresh: Boolean, onReview: () -> Unit) {
    val colors = AssistantTheme.colors
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp).clip(shape)
            .background(colors.accent2.fade(10f)).border(1.dp, colors.accent2.fade(30f), shape)
            .clickable(onClick = onReview).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(Lucide.ShieldAlert, size = 16.dp, tint = colors.accent2)
        T(
            stringResource(R.string.artifact_needs_approval),
            Modifier.weight(1f),
            style = Text.sm.copy(fontWeight = FontWeight.Medium),
            color = colors.fg,
        )
        DialogButton(stringResource(R.string.artifact_approve), primary = true, onClick = onReview)
    }
}

/** Approve the hosts a page asks to reach (and its refresh); the server then makes those requests. */
@Composable
private fun ArtifactApprovalsDialog(hosts: List<String>, pendingRefresh: Boolean, refresh: ArtifactRefresh?, onAllow: () -> Unit, onDismiss: () -> Unit) {
    DialogCard(title = stringResource(R.string.artifact_approvals_title), onDismiss = onDismiss) {
        T(stringResource(R.string.artifact_approvals_body), style = Text.sm, color = AssistantTheme.colors.fgMuted)
        Column(Modifier.padding(top = 12.dp).heightIn(max = 320.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            for (host in hosts) {
                T(host, Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(AssistantTheme.colors.surface).padding(10.dp), style = Text.sm, color = AssistantTheme.colors.fg)
            }
            if (pendingRefresh) {
                T(
                    stringResource(R.string.artifact_refresh_allow),
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(AssistantTheme.colors.surface).padding(10.dp),
                    style = Text.sm.copy(fontWeight = FontWeight.Medium),
                    color = AssistantTheme.colors.fg,
                )
                refresh?.script?.let { script ->
                    LabeledBlock(stringResource(R.string.artifact_refresh_script), script)
                }
                refresh?.scriptSource?.takeIf { it.isNotBlank() }?.let { source ->
                    LabeledBlock(
                        if (refresh.scriptTruncated) stringResource(R.string.artifact_refresh_truncated) else null,
                        source,
                        mono = true,
                    )
                }
                refresh?.prompt?.takeIf { it.isNotBlank() }?.let { prompt ->
                    LabeledBlock(stringResource(R.string.artifact_refresh_prompt), prompt)
                }
            }
        }
        Row(Modifier.padding(top = 20.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
            DialogButton(stringResource(R.string.artifact_not_now), onClick = onDismiss)
            DialogButton(stringResource(R.string.artifact_allow), primary = true, enabled = hosts.isNotEmpty() || pendingRefresh, onClick = onAllow)
        }
    }
}

/** A labelled, wrapped block inside the approvals dialog; [mono] for the refresh script's source. */
@Composable
private fun LabeledBlock(label: String?, text: String, mono: Boolean = false) {
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(AssistantTheme.colors.surface).padding(10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        label?.let { T(it, style = Text.xs.copy(fontWeight = FontWeight.SemiBold), color = AssistantTheme.colors.fgSubtle) }
        T(
            text,
            style = if (mono) Text.xs.copy(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace) else Text.sm,
            color = AssistantTheme.colors.fg,
        )
    }
}

/** The confirmation before a link leaves for the browser, with "always" for this host on this artifact. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ArtifactLinkDialog(url: String, host: String, onAlways: () -> Unit, onOpen: () -> Unit, onDismiss: () -> Unit) {
    DialogCard(title = stringResource(R.string.artifact_open_link_title), onDismiss = onDismiss) {
        T(url, Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(AssistantTheme.colors.surface).padding(10.dp), style = Text.xs, color = AssistantTheme.colors.fgMuted)
        // Three buttons and a long "always allow <host>": a phone wraps them instead of squeezing Open away.
        FlowRow(
            Modifier.padding(top = 20.dp).fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            DialogButton(stringResource(R.string.artifact_cancel), onClick = onDismiss)
            if (host.isNotEmpty()) DialogButton(stringResource(R.string.artifact_always_allow, host), onClick = onAlways)
            DialogButton(stringResource(R.string.artifact_open), primary = true, onClick = onOpen)
        }
    }
}

/** The app's dialog style, for the viewer's questions. */
@Composable
private fun DialogCard(title: String, onDismiss: () -> Unit, content: @Composable () -> Unit) {
    Overlay {
        val colors = AssistantTheme.colors
        BackHandler(onBack = onDismiss)
        val scrim = remember { MutableTransitionState(false) }.apply { targetState = true }
        val card = remember { MutableTransitionState(false) }.apply { targetState = true }
        Box(Modifier.fillMaxSize()) {
            Scrim(scrim, 0.45f, onDismiss)
            AnimatedVisibility(card, Modifier.align(Alignment.Center), enter = fadeIn(tween(150)) + scaleIn(tween(180), 0.96f), exit = fadeOut()) {
                val shape = RoundedCornerShape(24.dp)
                Column(
                    Modifier.padding(12.dp).widthIn(max = 448.dp).fillMaxWidth()
                        .dropShadow(shape, Shadow(radius = 40.dp, spread = (-12).dp, offset = DpOffset(0.dp, 10.dp), color = colors.shadow))
                        .clip(shape).background(colors.bg).border(1.dp, colors.border, shape).padding(20.dp),
                ) {
                    T(title, style = Text.lg.copy(fontWeight = FontWeight.SemiBold), color = colors.fg)
                    Box(Modifier.padding(top = 8.dp)) { content() }
                }
            }
        }
    }
}

/** The host of a link, for the "always" choice and the approved list. */
internal fun hostOf(url: String): String = runCatching { URI(url).host }.getOrNull() ?: ""
