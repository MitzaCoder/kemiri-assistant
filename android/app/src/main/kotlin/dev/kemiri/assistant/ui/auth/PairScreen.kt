package dev.kemiri.assistant.ui.auth

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.data.PairLink
import dev.kemiri.assistant.data.PairingProblem
import dev.kemiri.assistant.data.SignIn
import dev.kemiri.assistant.ui.AppViewModel
import dev.kemiri.assistant.ui.PairingState
import dev.kemiri.assistant.ui.chat.DialogButton
import dev.kemiri.assistant.ui.components.Aurora
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text

/**
 * The app's way in (`AUTH.md`): pairing. A link the server made, in the QR
 * code the phone's camera reads or pasted here, is exchanged for a session;
 * the app checks the server it reached is the one the link was made for before
 * the token goes to it. There is no password, and no session without a link.
 *
 * It shows whenever this phone has no session, or the server ended it, and
 * over everything while a link is being exchanged. What the phone kept offline
 * stays on disk and goes out once it is paired.
 */
@Composable
fun PairScreen(vm: AppViewModel, state: SignIn, pairing: PairingState) {
    val colors = AssistantTheme.colors
    var link by rememberSaveable { mutableStateOf("") }
    var badLink by remember { mutableStateOf(false) }
    val busy = pairing == PairingState.Working

    val failed = pairing as? PairingState.Failed
    val error = when {
        failed != null -> problemText(failed.problem)
        badLink -> stringResource(R.string.auth_pair_bad_link)
        else -> null
    }

    fun submit() {
        if (busy) return
        val parsed = PairLink.parse(link)
        badLink = parsed == null
        if (parsed != null) vm.pair(parsed)
    }

    Box(Modifier.fillMaxSize().background(colors.bg)) {
        Aurora(Modifier.fillMaxSize())
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).imePadding()
                .windowInsetsPadding(WindowInsets.navigationBars).padding(horizontal = 24.dp, vertical = 32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Column(
                Modifier.widthIn(max = 384.dp).fillMaxWidth(),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Box(Modifier.size(44.dp).clip(RoundedCornerShape(16.dp)).background(colors.grad()))
                T(stringResource(R.string.app_name), style = Text.xl4.copy(fontWeight = FontWeight(600), letterSpacing = (-0.5).sp), color = colors.fg)
                T(stringResource(R.string.auth_pair_title), style = Text.lg.copy(fontWeight = FontWeight(500)), color = colors.fg)
                T(stringResource(R.string.auth_pair_hint), style = Text.sm, color = colors.fgMuted)
                if (state == SignIn.Expired && pairing == PairingState.Idle) {
                    T(stringResource(R.string.auth_expired), style = Text.sm, color = colors.danger)
                }

                val shape = RoundedCornerShape(16.dp)
                Column(
                    Modifier.padding(top = 12.dp).fillMaxWidth().clip(shape)
                        .background(colors.surface.copy(alpha = 0.7f)).border(1.dp, colors.border, shape)
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Field(stringResource(R.string.auth_pair_link), link, onDone = ::submit, onChange = { link = it })
                    if (error != null) T(error, style = Text.sm, color = colors.danger)
                    // The server's own words, when it gave any: which address failed, what it said.
                    failed?.detail?.takeIf { it.isNotBlank() && it != error }?.let {
                        T(it, style = Text.xs, color = colors.fgSubtle)
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                        // A link came while this phone was paired: its session still works.
                        if (state == SignIn.In && !busy) {
                            DialogButton(stringResource(R.string.auth_pair_leave), onClick = vm::leavePairing)
                        }
                        DialogButton(
                            if (busy) stringResource(R.string.auth_pairing) else stringResource(R.string.auth_pair),
                            primary = true,
                            enabled = !busy && link.isNotBlank(),
                            onClick = ::submit,
                        )
                    }
                }
                T(stringResource(R.string.auth_pair_source), Modifier.padding(top = 4.dp), style = Text.xs, color = colors.fgSubtle)
            }
        }
    }
}

/** Why a link did not pair this phone, in the words the pairing screen uses. */
@Composable
private fun problemText(problem: PairingProblem): String = stringResource(
    when (problem) {
        PairingProblem.BadLink -> R.string.auth_pair_bad_link
        PairingProblem.Insecure -> R.string.auth_pair_insecure
        PairingProblem.Unreachable -> R.string.auth_pair_unreachable
        PairingProblem.WrongServer -> R.string.auth_pair_wrong_server
        PairingProblem.Refused -> R.string.auth_pair_refused
        PairingProblem.RateLimited -> R.string.auth_pair_rate_limited
        PairingProblem.NoSession -> R.string.auth_pair_no_session
    },
)

/** A labelled text field, as the login page's `input.field`; it submits on Done. */
@Composable
private fun Field(
    label: String,
    value: String,
    onDone: (() -> Unit)? = null,
    onChange: (String) -> Unit,
) {
    val colors = AssistantTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val shape = RoundedCornerShape(12.dp)
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        T(label, style = Text.sm, color = colors.fgMuted)
        Box(
            Modifier.fillMaxWidth().heightIn(min = 44.dp).background(colors.bg, shape)
                .border(1.dp, if (focused) colors.accent2 else colors.border, shape)
                .padding(horizontal = 14.dp, vertical = 11.dp),
        ) {
            BasicTextField(
                value = value,
                onValueChange = onChange,
                modifier = Modifier.fillMaxWidth(),
                textStyle = Text.base.copy(color = colors.fg),
                cursorBrush = SolidColor(colors.accent2),
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { onDone?.invoke() }),
                interactionSource = interaction,
            )
        }
    }
}
