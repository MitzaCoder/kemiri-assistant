package dev.kemiri.assistant.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo

/** The window's width in dp, for the web's breakpoints (sm 640, lg 1024); right in split screen too. */
@Composable
@ReadOnlyComposable
fun windowWidthDp(): Float = with(LocalDensity.current) { LocalWindowInfo.current.containerSize.width.toDp().value }

@Composable
@ReadOnlyComposable
fun windowHeightDp(): Float = with(LocalDensity.current) { LocalWindowInfo.current.containerSize.height.toDp().value }
