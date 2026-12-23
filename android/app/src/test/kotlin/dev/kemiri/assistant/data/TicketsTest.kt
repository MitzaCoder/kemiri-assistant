package dev.kemiri.assistant.data

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TicketsTest {
    private fun card(json: String) = WireJson.parseToJsonElement(json).jsonObject

    private val paid = card(
        """
        {"type":"train.ticket","stage":"paid","order_id":445607,"from":"București Nord","to":"Sinaia",
         "legs":[{"rank":"IR","train":"16595","dep":"2026-10-02T07:30","arr":"2026-10-02T09:10"}],
         "passengers":[{"name":"Ana Pop","seat":"2/82","qr":"9T1#IRC#16595"},{"name":"Ion Pop","seat":"2/83","qr":"9T2#IRC#16595"}],
         "extras":[{"train":"16595","dep":"2026-10-02T07:30","description":"Bicicleta","qr":"9E3#IRC#16595"}],
         "reservations":[{"train":"16595","qr":"R#IRC#16595#275#26"}]}
        """,
    )

    @Test
    fun readsTheServersTicketsAndSkipsWhatItCannot() {
        val body = """{"tickets":[{"orderId":445607,"card":$paid,"departs":1790000000000,"until":1790006000000,"chat":"c1"},
            {"orderId":2,"departs":1},{"card":{},"departs":1},{"orderId":3,"card":{},"departs":5,"until":6,"chat":null}]}"""
        val tickets = parseTickets(body)
        assertEquals(listOf(445607L, 3L), tickets.map { it.orderId })
        assertEquals("c1", tickets[0].chat)
        assertNull(tickets[1].chat)
        assertEquals(emptyList<Ticket>(), parseTickets("""{"tickets":null}"""))
    }

    @Test
    fun listsEveryCodeOfAPaidTicketWithWhatItIsFor() {
        assertEquals(
            listOf(
                TicketCode("9T1#IRC#16595", "Ana Pop", "IR 16595 · 2/82 · 07:30"),
                TicketCode("9T2#IRC#16595", "Ion Pop", "IR 16595 · 2/83 · 07:30"),
                TicketCode("9E3#IRC#16595", "Bicicleta", "IR 16595 · 07:30"),
                TicketCode("R#IRC#16595#275#26", "Seat reservation", "IR 16595"),
            ),
            ticketCodes(paid, "Extra ticket", "Seat reservation"),
        )
    }

    @Test
    fun hasNoCodesUnlessPaid() {
        val held = JsonObject(paid + ("stage" to WireJson.parseToJsonElement("\"held\"")))
        assertTrue(ticketCodes(held, "", "").isEmpty())
        assertTrue(ticketCodes(card("""{"stage":"paid","legs":[],"passengers":[{"name":"x"}]}"""), "", "").isEmpty())
    }

    @Test
    fun remindsHalfAnHourBeforeDepartureOrAtOnceWhenLater() {
        val ticket = Ticket(1, paid, departs = 10_000_000L, until = 11_000_000L, chat = null)
        assertEquals(10_000_000L - 30 * 60_000L, reminderAt(ticket, now = 0L))
        assertEquals(9_500_000L, reminderAt(ticket, now = 9_500_000L))
        assertNull(reminderAt(ticket, now = 10_000_001L))
    }

    @Test
    fun readsTheHourOfALocalTime() {
        assertEquals("07:30", hourOf("2026-10-02T07:30"))
        assertEquals("", hourOf("2026-10-02"))
        assertEquals("", hourOf(null))
    }
}
