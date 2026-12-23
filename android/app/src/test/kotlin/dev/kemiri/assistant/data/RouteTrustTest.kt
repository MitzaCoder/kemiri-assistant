package dev.kemiri.assistant.data

import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Which addresses a pairing token or the session may go to (`AUTH.md`): the
 * server's id is public, so only TLS keeps them from whoever answers at an
 * address, and the phone's own loopback is never trusted.
 */
class RouteTrustTest {
    private fun yes(url: String, debug: Boolean = false) = assertTrue(url, mayCarrySession(url.toHttpUrl(), debug))
    private fun no(url: String, debug: Boolean = false) = assertFalse(url, mayCarrySession(url.toHttpUrl(), debug))

    @Test
    fun httpsIsTrustedWithThePlatformsCertificateCheck() {
        yes("https://kemiri-assistant.example")
        yes("https://kemiri-assistant.example.ts.net/api/models")
        yes("https://192.168.1.20:5199/")
        yes("https://kemiri-assistant.example:8443/")
    }

    @Test
    fun plainHttpIsNot() {
        no("http://kemiri-assistant.example")
        no("http://192.168.1.20:5199/")
        no("http://kemiri-assistant.example.ts.net/")
        // Not even in a debug build, apart from the emulator's host.
        no("http://192.168.1.20:5199/", debug = true)
        no("http://kemiri-assistant.example", debug = true)
    }

    @Test
    fun theEmulatorHostIsTheOnlyPlainHttpExceptionAndOnlyInDebugBuilds() {
        yes("http://10.0.2.2:5199/", debug = true)
        no("http://10.0.2.2:5199/")
        // A lookalike is another host.
        no("http://10.0.2.20:5199/", debug = true)
        no("http://10.0.2.2.evil.test:5199/", debug = true)
    }

    @Test
    fun thePhoneItselfIsNeverTrusted() {
        no("http://127.0.0.1:5199/", debug = true)
        no("http://127.0.0.1:5199/")
        no("http://localhost:5199/", debug = true)
        no("http://[::1]:5199/", debug = true)
        // A certificate for the loopback address does not make it the server.
        no("https://127.0.0.1:5199/")
        no("https://localhost:5199/")
        no("https://[::1]:5199/")
    }
}
