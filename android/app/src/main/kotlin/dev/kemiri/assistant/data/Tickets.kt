package dev.kemiri.assistant.data

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull

/**
 * A train ticket the server keeps (the web's `#lib/apps/tickets/types`):
 * the order's `train.ticket` card, with its codes and PDF, when its first
 * train leaves and its last arrives, and the chat it was shown in.
 */
@Immutable
data class Ticket(val orderId: Long, val card: JsonObject, val departs: Long, val until: Long, val chat: String?)

/** One code to scan and what it is for (the web's `TicketCode`). */
@Immutable
data class TicketCode(val qr: String, val title: String, val detail: String)

private fun JsonElement?.text() = (this as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
private fun JsonObject.objects(key: String) = (this[key] as? JsonArray)?.filterIsInstance<JsonObject>() ?: emptyList()

/** `{ tickets: Ticket[] }` from `GET /api/apps/tickets`, or the phone's copy of it. */
fun parseTickets(body: String): List<Ticket> =
    (WireJson.parseToJsonElement(body).jsonObject["tickets"] as? JsonArray)?.mapNotNull { element ->
        val o = element as? JsonObject ?: return@mapNotNull null
        val card = o["card"] as? JsonObject ?: return@mapNotNull null
        Ticket(
            orderId = (o["orderId"] as? JsonPrimitive)?.longOrNull ?: return@mapNotNull null,
            card = card,
            departs = (o["departs"] as? JsonPrimitive)?.longOrNull ?: return@mapNotNull null,
            until = (o["until"] as? JsonPrimitive)?.longOrNull ?: 0L,
            chat = o["chat"].text(),
        )
    } ?: emptyList()

/** "HH:MM" of a card's local "YYYY-MM-DDTHH:MM". */
fun hourOf(value: String?): String = if (value != null && value.length >= 16 && value[10] == 'T') value.substring(11, 16) else ""

/**
 * Every code on a paid ticket card: the passengers', then the extras' and
 * the reservations' (the web's `ticketCodes`). None for other stages.
 */
fun ticketCodes(card: JsonObject, extra: String, reservation: String): List<TicketCode> {
    if (card["stage"].text() != "paid") return emptyList()
    val legs = card.objects("legs")
    val only = legs.singleOrNull()
    fun train(number: String?) = number?.let { n ->
        listOfNotNull(legs.firstOrNull { it["train"].text() == n }?.get("rank").text(), n).joinToString(" ")
    } ?: ""
    fun line(vararg parts: String?) = parts.filterNot { it.isNullOrEmpty() }.joinToString(" · ")
    return card.objects("passengers").mapNotNull { p ->
        val qr = p["qr"].text()?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
        TicketCode(qr, p["name"].text() ?: "", line(train(p["train"].text() ?: only?.get("train").text()), p["seat"].text(), hourOf(only?.get("dep").text())))
    } + card.objects("extras").mapNotNull { e ->
        val qr = e["qr"].text()?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
        TicketCode(qr, e["description"].text()?.takeIf { it.isNotEmpty() } ?: extra, line(train(e["train"].text()), hourOf(e["dep"].text())))
    } + card.objects("reservations").mapNotNull { r ->
        val qr = r["qr"].text()?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
        TicketCode(qr, reservation, line(train(r["train"].text()), hourOf(r["dep"].text())))
    }
}

/** When to remind of a ticket: [before] its departure, or nothing when that has passed. */
fun reminderAt(ticket: Ticket, now: Long, before: Long = 30 * 60_000L): Long? =
    (ticket.departs - before).takeIf { ticket.departs > now }?.coerceAtLeast(now)
