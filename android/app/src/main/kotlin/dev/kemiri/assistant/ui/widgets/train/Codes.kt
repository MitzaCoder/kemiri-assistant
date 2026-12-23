package dev.kemiri.assistant.ui.widgets.train

import android.view.WindowManager
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.TicketCode
import dev.kemiri.assistant.ui.components.QrCode
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.components.windowHeightDp
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.theme.textStyle
import kotlinx.coroutines.launch

/**
 * A ticket's codes for the conductor (the web's `TicketCodes.svelte`): one
 * at a time, swiped through, as large as the screen allows, black on white
 * whatever the theme, the screen at full brightness and kept on meanwhile.
 */
@Composable
fun TicketCodesDialog(codes: List<TicketCode>, route: String, start: Int = 0, onDismiss: () -> Unit) {
    Dialog(onDismiss, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        DisposableEffect(window) {
            window?.attributes = window?.attributes?.apply { screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_FULL }
            window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            onDispose {}
        }
        val pager = rememberPagerState(start.coerceIn(0, (codes.size - 1).coerceAtLeast(0))) { codes.size }
        val scope = rememberCoroutineScope()
        val closeLabel = stringResource(R.string.close)
        val ink = Color(0xFF111111)
        val soft = Color(0xFF555555)
        Box(Modifier.fillMaxSize().background(Color.White).windowInsetsPadding(WindowInsets.safeDrawing)) {
            Box(
                Modifier.align(Alignment.TopEnd).padding(12.dp).size(44.dp).clip(CircleShape).clickable(onClick = onDismiss)
                    .semantics { contentDescription = closeLabel },
                contentAlignment = Alignment.Center,
            ) { Icon(Lucide.X, size = 24.dp, tint = Color(0xFF333333)) }
            Column(
                Modifier.fillMaxSize().padding(horizontal = 20.dp, vertical = 56.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterVertically),
            ) {
                T(route, style = textStyle(0.9f, weight = 600).copy(textAlign = TextAlign.Center), color = soft)
                HorizontalPager(pager, Modifier.fillMaxWidth()) { page ->
                    val code = codes[page]
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        QrCode(code.qr, Modifier.widthIn(max = (windowHeightDp() * 0.55f).dp).fillMaxWidth(), label = code.title)
                        T(code.title, style = textStyle(1.35f, weight = 700).copy(textAlign = TextAlign.Center), color = ink)
                        T(code.detail, style = textStyle(1f).copy(fontFeatureSettings = "tnum", textAlign = TextAlign.Center), color = Color(0xFF444444))
                    }
                }
                if (codes.size > 1) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                        PagerButton(Lucide.ChevronLeft, stringResource(R.string.t_codes_prev)) {
                            scope.launch { pager.animateScrollToPage((pager.currentPage - 1 + codes.size) % codes.size) }
                        }
                        T(stringResource(R.string.t_codes_count, pager.currentPage + 1, codes.size), style = textStyle(0.95f), color = Color(0xFF444444))
                        PagerButton(Lucide.ChevronRight, stringResource(R.string.t_codes_next)) {
                            scope.launch { pager.animateScrollToPage((pager.currentPage + 1) % codes.size) }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PagerButton(icon: dev.kemiri.assistant.ui.icons.LucideIcon, label: String, onClick: () -> Unit) {
    Box(
        Modifier.size(44.dp).clip(CircleShape).background(Color(0xFFF1F1F4)).clickable(onClick = onClick).semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { Icon(icon, size = 24.dp, tint = Color(0xFF222222)) }
}
