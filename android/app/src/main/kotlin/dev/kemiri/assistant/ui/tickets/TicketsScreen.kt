package dev.kemiri.assistant.ui.tickets

import dev.kemiri.assistant.ui.LocalAssistantName
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import dev.kemiri.assistant.R
import dev.kemiri.assistant.app
import dev.kemiri.assistant.data.ticketCodes
import dev.kemiri.assistant.ui.AppViewModel
import dev.kemiri.assistant.ui.Route
import dev.kemiri.assistant.ui.chat.Chrome
import dev.kemiri.assistant.ui.chat.PageHeader
import dev.kemiri.assistant.ui.components.IconButton
import dev.kemiri.assistant.ui.components.T
import dev.kemiri.assistant.ui.icons.Icon
import dev.kemiri.assistant.ui.icons.Lucide
import dev.kemiri.assistant.ui.notes.sidePadding
import dev.kemiri.assistant.ui.theme.AssistantTheme
import dev.kemiri.assistant.ui.theme.Text
import dev.kemiri.assistant.ui.widgets.train.TicketCodesDialog
import dev.kemiri.assistant.ui.widgets.train.TrainTicketCard
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/**
 * The train tickets still to travel on (the web's `TicketsView.svelte`),
 * from the phone's copy, so they show offline, refreshed from the server
 * when it is reachable. [open] shows that order's codes at once (the
 * reminder before departure).
 */
@Composable
fun TicketsScreen(vm: AppViewModel, chrome: Chrome, open: Long?) {
    val colors = AssistantTheme.colors
    val keeper = LocalContext.current.app.tickets
    LaunchedEffect(Unit) { keeper.refresh() }
    val tickets = keeper.tickets
    var opened by rememberSaveable { mutableStateOf<Long?>(null) }
    val extra = stringResource(R.string.t_code_extra)
    val reservation = stringResource(R.string.t_code_reservation)

    Column(Modifier.fillMaxSize()) {
        PageHeader(chrome, stringResource(R.string.tickets), actions = {
            IconButton(Lucide.RotateCw, stringResource(R.string.refresh), { keeper.refresh() }, size = 36.dp, iconSize = 18.dp)
        })
        val side = sidePadding()
        LazyColumn(
            Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.navigationBars),
            contentPadding = PaddingValues(start = side, end = side, top = 4.dp, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            item(key = "intro") {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    T(stringResource(R.string.tickets_intro, LocalAssistantName.current), style = Text.sm, color = colors.fgMuted)
                    if (!LocalContext.current.app.offline.reachable) T(stringResource(R.string.tickets_offline), style = Text.xs, color = colors.warning)
                }
            }
            if (tickets.isEmpty()) item(key = "empty") {
                Column(Modifier.fillMaxWidth().padding(vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Icon(Lucide.Ticket, size = 32.dp, tint = colors.fgSubtle)
                    T(stringResource(R.string.tickets_empty, LocalAssistantName.current), style = Text.sm, color = colors.fgSubtle)
                }
            }
            items(tickets, key = { it.orderId }) { ticket ->
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    TrainTicketCard(ticket.card)
                    ticket.chat?.let { chat ->
                        Row(
                            Modifier.align(Alignment.End).clip(RoundedCornerShape(8.dp)).clickable { vm.navigate(Route.Chat(chat)) }.padding(4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Icon(Lucide.MessageSquare, size = 14.dp, tint = colors.fgSubtle)
                            T(stringResource(R.string.tickets_open_chat), style = Text.xs, color = colors.fgSubtle)
                        }
                    }
                }
            }
        }
    }

    // The reminder's tap: that ticket's codes, full screen, once.
    val shown = tickets.firstOrNull { it.orderId == open && opened != open }
    if (shown != null) {
        val codes = ticketCodes(shown.card, extra, reservation)
        fun text(key: String) = (shown.card[key] as? JsonPrimitive)?.contentOrNull ?: ""
        if (codes.isNotEmpty()) TicketCodesDialog(codes, "${text("from")} → ${text("to")}") { opened = open }
        else LaunchedEffect(open) { opened = open }
    }
}
