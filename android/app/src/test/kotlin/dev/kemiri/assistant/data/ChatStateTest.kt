package dev.kemiri.assistant.data

import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

class ChatStateTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)

    @After
    fun stop() = scope.cancel()

    private fun confirm(id: String) = UiRequest.Confirm(id, "Run a command?", "ls")

    private fun chatWith(vararg requests: UiRequest) =
        ChatState("chat", AssistantApi(base = { "http://localhost/".toHttpUrl() }), scope).apply { uiRequests = requests.toList() }

    @Test
    fun hidesTheQuestionOnceTheAnswerGetsThrough() {
        val chat = chatWith(confirm("a"), confirm("b"))
        var seen: List<String>? = null
        chat.answer(confirm("a"), "closed") {
            seen = chat.uiRequests.map { it.id }
            true
        }

        assertEquals(listOf("b"), seen)
        assertEquals(listOf("b"), chat.uiRequests.map { it.id })
        assertEquals(emptyList<Toast>(), chat.toasts.toList())
    }

    @Test
    fun saysSoWhenTheQuestionHadAlreadyClosed() {
        val chat = chatWith(confirm("a"))
        chat.answer(confirm("a"), "closed") { false }

        assertEquals(emptyList<UiRequest>(), chat.uiRequests)
        assertEquals(listOf("closed" to "info"), chat.toasts.map { it.message to it.level })
    }

    @Test
    fun showsTheQuestionAgainFirstWhenTheAnswerDoesNotGetThrough() {
        val chat = chatWith(confirm("a"), confirm("b"))
        chat.answer(confirm("a"), "closed") { throw IOException("offline") }

        assertEquals(listOf("a", "b"), chat.uiRequests.map { it.id })
        assertEquals(listOf("offline" to "error"), chat.toasts.map { it.message to it.level })
    }

    @Test
    fun doesNotShowItTwiceWhenASnapshotBroughtItBackMeanwhile() {
        val chat = chatWith(confirm("a"))
        chat.answer(confirm("a"), "closed") {
            chat.uiRequests = listOf(confirm("a"))
            throw IOException("offline")
        }

        assertEquals(listOf("a"), chat.uiRequests.map { it.id })
    }
}
