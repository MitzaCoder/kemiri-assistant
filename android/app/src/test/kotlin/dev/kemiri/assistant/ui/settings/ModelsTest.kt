package dev.kemiri.assistant.ui.settings

import dev.kemiri.assistant.data.ModelRef
import dev.kemiri.assistant.data.ModelRuns
import dev.kemiri.assistant.data.ModelUse
import dev.kemiri.assistant.data.ModelUseInfo
import dev.kemiri.assistant.data.ServerSettings
import dev.kemiri.assistant.data.ThinkingLevel
import dev.kemiri.assistant.data.ThinkingLevel.High
import dev.kemiri.assistant.data.ThinkingLevel.Low
import dev.kemiri.assistant.data.ThinkingLevel.Medium
import dev.kemiri.assistant.data.ThinkingLevel.Minimal
import dev.kemiri.assistant.data.ThinkingLevel.XHigh
import dev.kemiri.assistant.data.WireJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ModelsTest {
    private val flash = ModelRef("llama-swap", "flash")
    private val gemma = ModelRef("llama-swap", "gemma")
    private val levels = mapOf(flash to listOf(Low, Medium, XHigh), gemma to ThinkingLevel.entries)

    private fun settings(vararg uses: Pair<ModelUse, ModelUseInfo>) =
        ServerSettings(flash, "medium", uses.associate { (use, info) -> use.wire to info })

    @Test
    fun fitsAnEffortToWhatTheModelHasHigherFirst() {
        assertEquals(XHigh, fitLevel(listOf(Low, Medium, XHigh), High))
        assertEquals(Low, fitLevel(listOf(Low, Medium, XHigh), Minimal))
        assertEquals(Medium, fitLevel(listOf(Low, Medium), XHigh))
        assertEquals(High, fitLevel(emptyList(), High))
    }

    @Test
    fun showsAPickedModelAtOnceWithTheEffortFittedToIt() {
        val before = settings(ModelUse.Drafts to ModelUseInfo(runs = ModelRuns(flash, "low")))
        val after = patched(before, ModelUse.Drafts, Change(gemma), null) { levels.getValue(it) }.use(ModelUse.Drafts)!!
        assertEquals(gemma, after.model)
        assertNull(after.thinkingLevel)
        // Drafts without an effort picked run at a low one.
        assertEquals(ModelRuns(gemma, "low"), after.runs)
    }

    @Test
    fun runsCommandChecksOnTheChatsModelUntilOneIsPicked() {
        val checker = ModelRef("llama-swap", "checker")
        val all = levels + (checker to ThinkingLevel.entries)
        val own = patched(settings(), ModelUse.Guard, null, Change(null)) { all.getValue(it) }.use(ModelUse.Guard)!!
        assertEquals(ModelRuns(flash, "off"), own.runs)
        val picked = patched(settings(), ModelUse.Guard, Change(checker), null) { all.getValue(it) }.use(ModelUse.Guard)!!
        assertEquals(ModelRuns(checker, "off"), picked.runs)
    }

    @Test
    fun followsTheChatsAgainOnNull() {
        val before = settings(ModelUse.Tasks to ModelUseInfo(gemma, "minimal", ModelRuns(gemma, "minimal")))
        val model = patched(before, ModelUse.Tasks, Change(null), null) { levels.getValue(it) }.use(ModelUse.Tasks)!!
        assertEquals(ModelUseInfo(null, "minimal", ModelRuns(flash, "low")), model)
        val effort = patched(before, ModelUse.Tasks, null, Change(null)) { levels.getValue(it) }.use(ModelUse.Tasks)!!
        assertEquals(ModelUseInfo(gemma, null, ModelRuns(gemma, "medium")), effort)
    }

    @Test
    fun readsEachPartFromTheServer() {
        val json = """
            {"defaultModel":{"provider":"llama-swap","id":"flash"},"defaultThinkingLevel":"medium",
             "uses":{"checkins":{"model":{"provider":"llama-swap","id":"gone"},"thinkingLevel":null,
               "runs":{"model":{"provider":"llama-swap","id":"flash"},"thinkingLevel":"medium"},"unavailable":true}}}
        """
        val info = WireJson.decodeFromString(ServerSettings.serializer(), json).use(ModelUse.Checkins)!!
        assertEquals(ModelUseInfo(ModelRef("llama-swap", "gone"), null, ModelRuns(flash, "medium"), unavailable = true), info)
        // An older server without them still loads.
        assertEquals(emptyMap<String, ModelUseInfo>(), WireJson.decodeFromString(ServerSettings.serializer(), """{"defaultModel":{"provider":"a","id":"b"}}""").uses)
    }
}
