package dev.kemiri.assistant.ui.markdown

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** `$` starts math only when it is math; prices and the like stay text. */
class MathTest {
    private fun inlines(source: String) = (toBlocks(source, false).single().block as Block.Para).inlines

    @Test
    fun keepsDollarsThatAreNotMathAsText() {
        for (source in listOf(
            "It raised \$500 million",
            "It costs \$5 and \$10 now",
            "A \$ alone",
            "Ends with \$",
            "Price: \$3\nnext line \$4",
            "Three \$\$\$ in a row",
            "Spaced \$ x \$ out",
        )) {
            val parsed = inlines(source)
            assertTrue(source, parsed.none { it is Inline.Math })
            assertTrue(source, parsed.filterIsInstance<Inline.Run>().joinToString("") { it.text }.contains('$'))
        }
    }

    @Test
    fun parsesInlineMath() {
        assertEquals(listOf(Inline.Math("x^2")), inlines("Area \$x^2\$ here").filterIsInstance<Inline.Math>())
        assertEquals(listOf(Inline.Math("a+b")), inlines("Sum \$\$a+b\$\$.").filterIsInstance<Inline.Math>())
    }
}
