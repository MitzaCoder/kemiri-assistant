package dev.kemiri.assistant.ui.settings

import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * The notices screen reads what `scripts/notices.mjs` generates; these keep the
 * asset and the screen's expectations in step (the generator is not part of the
 * Gradle build).
 */
class LicencesTest {
    private val notices = readNotices(File("src/main/assets/third-party-notices.json").readText())

    @Test
    fun readsTheGeneratedNotices() {
        assertNotNull(notices)
        assertTrue(notices!!.intro.isNotEmpty())
        assertTrue(notices.sections.isNotEmpty())
        assertTrue(notices.licenses.isNotEmpty())
        assertTrue(notices.notes.isNotEmpty())
    }

    @Test
    fun everyGroupNamesALicenseWithItsTextOrSource() {
        for (section in notices!!.sections) {
            for (group in section.groups) {
                assertTrue("${section.title}: ${group.license}", group.components.isNotEmpty())
                val licence = notices.licence(group.license)
                assertNotNull("${section.title}: ${group.license}", licence)
                assertTrue(
                    "${section.title}: ${group.license} has no text or URL",
                    licence!!.text != null || licence.url != null,
                )
            }
        }
    }

    @Test
    fun theApkShipsTheLicensesWithExtraObligations() {
        val ids = notices!!.licenses.map { it.id }
        for (id in listOf("LGPL-2.1-only", "GPL-2.0-with-Classpath-Exception", "EPL-2.0", "OFL-1.1", "ISC")) {
            assertTrue(id, id in ids)
        }
        val classpath = notices.licence("GPL-2.0-with-Classpath-Exception")!!.text!!
        assertTrue(classpath.contains("GNU GENERAL PUBLIC LICENSE"))
        assertTrue(classpath.contains("CLASSPATH EXCEPTION"))
        assertTrue(classpath.contains("special exception"))
    }

    @Test
    fun theApkListsItsBundledAssets() {
        val names = notices!!.sections.flatMap { it.groups }.flatMap { it.components }.map { it.name }
        for (name in
            listOf(
                "io.github.rosemoe:editor",
                "io.github.rosemoe:language-textmate",
                "ru.noties:jlatexmath-android",
                "mermaid.js diagrams",
                "elkjs (layout, bundled in mermaid.js)",
                "Lucide icons",
                "Inter",
                "JetBrains Mono",
            )
        ) {
            assertTrue(name, name in names)
        }
    }
}
