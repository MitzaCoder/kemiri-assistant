package dev.kemiri.assistant.ui.components

import android.content.ClipData
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Copies [text] (read when tapped) and shows a check for 1.5 s. */
@Composable
fun CopyButton(text: () -> String, modifier: Modifier = Modifier) {
    val clipboard = LocalClipboard.current
    val haptics = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(1500)
            copied = false
        }
    }
    Pressable(
        onClick = {
            scope.launch {
                clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("Kemiri Assistant", text())))
                haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                copied = true
            }
        },
        modifier = modifier.size(28.dp),
        label = stringResource(if (copied) R.string.copied else R.string.copy),
    ) {
        AnimatedContent(
            copied,
            transitionSpec = { (fadeIn(tween(150)) + scaleIn(initialScale = 0.6f)) togetherWith fadeOut(tween(100)) },
            label = "copy",
        ) { done ->
            if (done) Icon(Lucide.Check, size = 14.dp, tint = Color(0xFF10B981)) else Icon(Lucide.Copy, size = 14.dp)
        }
    }
}
