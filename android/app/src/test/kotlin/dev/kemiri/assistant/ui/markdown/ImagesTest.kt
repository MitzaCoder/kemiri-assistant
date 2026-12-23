package dev.kemiri.assistant.ui.markdown

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Images in replies load nothing from elsewhere: only `data:` ones show in place. */
class ImagesTest {
    @Test
    fun showsDataImagesInPlace() {
        assertTrue(loadsInline("data:image/png;base64,iVBORw0KGgo="))
        assertTrue(loadsInline(" DATA:image/gif;base64,R0lGOD"))
    }

    @Test
    fun linksEveryOtherImage() {
        for (url in listOf(
            "https://evil.example/pixel.gif?code=482913",
            "http://192.168.1.10/x.png",
            "//evil.example/x.png",
            "HTTPS://EVIL.EXAMPLE/X.PNG",
            "ftp://evil.example/x.png",
            "content://com.android.contacts/x",
            "file:///sdcard/x.png",
            "/notes/x.png",
            "x.png",
            "data:text/html,<script>",
            "javascript:alert(1)",
            "",
        )) assertFalse(url, loadsInline(url))
    }

    private fun only(source: String) = (toBlocks(source, false).single().block as Block.Para).inlines.single()

    @Test
    fun parsesImagesWithTheirUrls() {
        assertEquals(Inline.Img("https://evil.example/p.gif?c=1", "map"), only("![map](https://evil.example/p.gif?c=1)"))
        assertEquals(Inline.Img("https://evil.example/r.gif", "ref"), only("![ref][r]\n\n[r]: https://evil.example/r.gif"))
    }
}
