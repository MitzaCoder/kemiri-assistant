package dev.kemiri.assistant.ui.markdown

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The streaming clean-up (`completeStreamingTable`, `completeInline`), which
 * closes a half-written reply so it renders as it will once finished.
 */
class StreamingTest {
    @Test
    fun completesATableHeaderWhenTheTextEndsInANewline() {
        // The trailing newline only ends the header's line; it must not hide the header.
        assertEquals("| a | b |\n| --- | --- |\n", completeStreamingTable("| a | b |\n"))
        assertEquals("| a | b |\n| --- | --- |", completeStreamingTable("| a | b |"))
    }

    @Test
    fun keepsACompleteTableWithItsTrailingNewline() {
        assertEquals("| a | b |\n| --- | --- |\n", completeStreamingTable("| a | b |\n| --- | --- |\n"))
    }

    @Test
    fun aBlankLineEndsTheTableRatherThanCompletingIt() {
        assertEquals("| a | b |\n\n", completeStreamingTable("| a | b |\n\n"))
    }

    @Test
    fun theCompletedHeaderParsesAsATable() {
        val block = toBlocks("| a | b |\n", true).single().block
        assertTrue(block.toString(), block is Block.Table)
    }

    @Test
    fun closesAnUnterminatedInlineMathDollar() {
        assertEquals("Area \$x^2\$", completeInline("Area \$x^2"))
        assertEquals("Area \$x^2\$ here", completeInline("Area \$x^2\$ here"))
        assertEquals("It costs \$5 and \$10", completeInline("It costs \$5 and \$10"))
    }

    @Test
    fun theCompletedInlineMathParsesAsMath() {
        val block = toBlocks("Area \$x^2", true).single().block as Block.Para
        assertEquals(listOf(Inline.Math("x^2")), block.inlines.filterIsInstance<Inline.Math>())
    }

    @Test
    fun closesAnUnterminatedBlockMathDollarRun() {
        assertEquals("\$\$x^2\n\$\$", completeInline("\$\$x^2"))
    }

    @Test
    fun aRunThatIsNotMathStaysText() {
        // Inside a code span or escaped, dollars are literal and must not be closed.
        assertEquals("Use `\$x` here", completeInline("Use `\$x` here"))
        assertEquals("Price \\\$5", completeInline("Price \\\$5"))
    }
}
