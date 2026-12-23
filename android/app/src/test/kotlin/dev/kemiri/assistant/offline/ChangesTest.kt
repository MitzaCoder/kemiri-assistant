package dev.kemiri.assistant.offline

import dev.kemiri.assistant.data.ApiException
import dev.kemiri.assistant.data.CheckinEvening
import dev.kemiri.assistant.data.CheckinOverview
import dev.kemiri.assistant.data.CheckinQuiet
import dev.kemiri.assistant.data.CheckinSettings
import dev.kemiri.assistant.data.ModelCatalog
import dev.kemiri.assistant.data.ModelRef
import dev.kemiri.assistant.data.ModelRuns
import dev.kemiri.assistant.data.ModelUseInfo
import dev.kemiri.assistant.data.PhoneNotification
import dev.kemiri.assistant.data.Reminder
import dev.kemiri.assistant.data.SessionSummary
import dev.kemiri.assistant.data.TaskInfo
import dev.kemiri.assistant.data.TaskInput
import dev.kemiri.assistant.data.TaskSchedule
import dev.kemiri.assistant.data.TriageState
import dev.kemiri.assistant.data.WireJson
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException
import java.nio.file.Files

private const val NOW = 1_790_000_000_000L
private const val MIN = 60_000L
private const val HOUR = 60 * MIN

private fun json(text: String) = WireJson.parseToJsonElement(text).jsonObject

class OverlayTest {
    private fun reminder(id: Long, status: String, text: String = "r$id") = Reminder(id, text, NOW + HOUR, status, "user", createdAt = NOW, editedAt = NOW)

    @Test
    fun showsRemindersAsTheQueuedChangesWillLeaveThem() {
        val kept = listOf(reminder(1, "set"), reminder(2, "suggested"), reminder(3, "set"), reminder(4, "done"))
        val mama = PhoneNotification(9, "WhatsApp", "com.whatsapp", sender = "Mama", text = "Pâine", postedAt = NOW)
        val changes = listOf(
            ReminderChange("a", NOW, 1, ReminderAction.Done),
            ReminderChange("b", NOW, 2, ReminderAction.Cancel),
            ReminderChange("c", NOW, 3, ReminderAction.Set, at = NOW + 2 * HOUR, text = "Mutat"),
            ReminderChange("d", NOW, 4, ReminderAction.Delete),
            ReminderChange("e", NOW, -5, ReminderAction.Create, "Pâine", NOW + 3 * HOUR, notifications = listOf(9)),
        )
        val shown = remindersWith(kept, changes, listOf(mama))
        assertEquals(listOf(1L to "done", 2L to "dismissed", 3L to "set", -5L to "set"), shown.map { it.id to it.status })
        assertEquals("Mutat", shown[2].text)
        assertEquals(NOW + 2 * HOUR, shown[2].at)
        assertEquals("Mama", shown[3].notifications.single().sender)
        assertEquals(setOf(1L, 2L, 3L, 4L, -5L), pendingReminders(changes))
    }

    @Test
    fun snoozesToTheNextFiveMinutesAfterAnHour_AsTheServerDoes() {
        val at = NOW - NOW % (5 * MIN) + 2 * MIN
        assertEquals(at - 2 * MIN + HOUR + 5 * MIN, snoozeTime(at))
        assertEquals(at - 2 * MIN + 2 * HOUR + 5 * MIN, snoozeTime(at, 120))
    }

    @Test
    fun showsChatsStartedOffline_MovedUp_Retagged_OrDeleted() {
        val kept = listOf(
            SessionSummary("a", "Vremea", modified = NOW - HOUR, tags = listOf("drum")),
            SessionSummary("b", "Benzină", modified = NOW - 2 * HOUR),
            SessionSummary("c", "Vechi", modified = NOW - 3 * HOUR),
        )
        val changes = listOf(
            NewChat("1", NOW, "local-x", ModelRef("p", "m"), "low"),
            SendMessage("2", NOW, "local-x", "Ce trenuri  sunt\nspre Sinaia?"),
            SendMessage("3", NOW + MIN, "b", "Și diesel?"),
            TagsChange("4", NOW, "a", listOf("drum", "munte"), listOf("drum")),
            DeleteChat("5", NOW, "c", "r"),
        )
        val shown = chatsWith(kept, changes)
        assertEquals(listOf("b", "local-x", "a"), shown.map { it.id })
        assertEquals("Ce trenuri sunt spre Sinaia?", shown[1].title)
        assertEquals(listOf("drum", "munte"), shown[2].tags)
        assertEquals(listOf("Ce trenuri  sunt\nspre Sinaia?"), queuedMessages(changes, "local-x").map { it.text })
    }

    @Test
    fun mergesTagsAsWhatEachSideAddedAndRemoved() {
        assertEquals(listOf("a", "d", "c"), mergeSet(listOf("a", "b"), listOf("a", "c"), listOf("a", "b", "d")))
    }

    @Test
    fun showsTasksMadeChangedPausedOrDeletedOffline() {
        val once = TaskSchedule.Once("2026-10-02T09:00")
        val kept = listOf(TaskInfo("t1", "Știri", "Ce e nou?", once, enabled = true), TaskInfo("t2", "Vechi", "x", once, enabled = true))
        val changes = listOf(
            TaskChange("a", NOW, "t1", TaskAction.Enabled, enabled = false, base = inputOf(kept[0])),
            TaskChange("b", NOW, "t2", TaskAction.Delete, base = inputOf(kept[1])),
            TaskChange("c", NOW, "local-t", TaskAction.Create, TaskInput("Nou", "Salut", once, null, enabled = true)),
        )
        val shown = tasksWith(kept, changes)
        assertEquals(listOf("t1" to false, "local-t" to true), shown.map { it.id to it.enabled })
        assertEquals(TaskInput("Știri", "Ce e nou?", once, null, null, null, true), inputOf(kept[0]))
    }

    @Test
    fun showsSettingsAsTheQueuedPatchesLeaveThem() {
        val runs = ModelRuns(ModelRef("p", "m"), "low")
        val catalog = ModelCatalog(emptyList(), ModelRef("p", "m"), "medium", mapOf("triage" to ModelUseInfo(runs = runs)))
        val patched = catalogWith(catalog, listOf(
            SettingsChange("a", NOW, json("""{"assistantName":"Ada","defaultThinkingLevel":"high","uses":{"triage":{"model":{"provider":"p","id":"small"}}}}"""), JsonObject(emptyMap())),
        ))!!
        assertEquals("Kemiri", catalog.assistantName)
        assertEquals("Ada", patched.assistantName)
        assertEquals("high", patched.defaultThinkingLevel)
        assertEquals(ModelRef("p", "small"), patched.uses["triage"]!!.model)
        assertEquals(ModelRef("p", "m"), patched.defaultModel)

        val settings = CheckinSettings(false, listOf("13:00"), 45, true, CheckinEvening(true, "21:30"), CheckinQuiet("22:30", "08:00"), "auto")
        val overview = CheckinOverview(settings, emptyList(), emptyList())
        assertTrue(checkinsWith(overview, listOf(CheckinsChange("b", NOW, json("""{"enabled":true}"""), json("""{"enabled":false}"""))))!!.settings.enabled)

        assertTrue(triageWith(TriageState(false), listOf(TriageChange("c", NOW, true, false)))!!.enabled)
        assertFalse(triageWith(TriageState(false), emptyList())!!.enabled)
    }

    @Test
    fun saysWhatASettingsPatchChangesAsItIsNow() {
        val current = json("""{"defaultModel":{"provider":"p","id":"m"},"defaultThinkingLevel":"low","uses":{"triage":{"model":null,"thinkingLevel":"low","runs":{}}}}""")
        val patch = json("""{"defaultThinkingLevel":"high","uses":{"triage":{"model":{"provider":"p","id":"small"}}}}""")
        assertEquals(json("""{"defaultThinkingLevel":"low","uses":{"triage":{"model":null}}}"""), settingsBase(patch, current))
    }
}

class QueueTest {
    private fun queue() = ChangeQueue(File(Files.createTempDirectory("queue").toFile(), "queue.json"))

    @Test
    fun keepsChangesInOrderAcrossRestarts() {
        val q = queue()
        q.add(ReminderChange("a", NOW, 1, ReminderAction.Done))
        q.add(TriageChange("b", NOW, true, false))
        val file = File(q.images.parentFile, "queue.json")
        val again = ChangeQueue(file)
        assertEquals(listOf("a", "b"), again.changes.map { it.id })
        again.remove(again.changes.first())
        assertEquals(listOf("b"), ChangeQueue(file).changes.map { it.id })
    }

    @Test
    fun namesWhatTheServerMadeByItsIdInTheChangesAfter() {
        val q = queue()
        q.add(NewChat("1", NOW, "local-x", ModelRef("p", "m"), "low"))
        q.add(SendMessage("2", NOW, "local-x", "Salut"))
        q.add(ReminderChange("3", NOW, -7, ReminderAction.Create, "Pâine", NOW + HOUR))
        q.add(ReminderChange("4", NOW, -7, ReminderAction.Done))
        q.resolve("local-x", "server-chat")
        q.resolve(ChangeQueue.reminderKey(-7), "42")
        assertEquals("server-chat", (q.changes[1] as SendMessage).chat)
        assertEquals(42L, (q.changes[3] as ReminderChange).reminder)
        assertEquals("server-chat", q.idOf("local-x"))
    }

    @Test
    fun parksWhatWaitsForTheUserAndPutsItBackFirstWhenKept() {
        val q = queue()
        val first = ReminderChange("a", NOW, 1, ReminderAction.Done, base = 5)
        q.add(first)
        q.add(TriageChange("b", NOW, true, false))
        val entry = NeedsYou(first, NeedsYouKind.Conflict, "Changed elsewhere", at = NOW)
        q.park(entry)
        assertEquals(listOf("b"), q.changes.map { it.id })
        assertEquals(listOf("a"), q.state.needsYou.map { it.change.id })
        q.settle(entry)
        q.first(first.copy(base = 9))
        assertEquals(listOf("a", "b"), q.changes.map { it.id })
        assertTrue(q.state.needsYou.isEmpty())
    }

    @Test
    fun dropsAChatStartedOfflineWhole_WithItsImages() {
        val q = queue()
        val image = q.keepImage(byteArrayOf(1, 2), "image/png")
        q.add(NewChat("1", NOW, "local-x", ModelRef("p", "m"), "low"))
        q.add(SendMessage("2", NOW, "local-x", "Salut", listOf(image)))
        q.add(TriageChange("3", NOW, true, false))
        q.dropChat("local-x")
        assertEquals(listOf("3"), q.changes.map { it.id })
        assertEquals(null, q.imageBytes(image))
    }
}

class ClassifyTest {
    private val edit = ReminderChange("a", NOW, 1, ReminderAction.Done)
    private val delete = ReminderChange("b", NOW, 1, ReminderAction.Delete)

    @Test
    fun tellsConflictsGoneRefusedAndOutOfReach() {
        val conflict = classify(edit, ApiException(409, "The reminder was changed elsewhere.", json("""{"current":{"id":1},"fields":["at"]}""")))
        assertEquals(Delivery.Conflict("The reminder was changed elsewhere.", json("""{"id":1}"""), listOf("at")), conflict)
        // A 409 without a conflict (a dialog answered after it closed) is a refusal.
        assertTrue(classify(edit, ApiException(409, "Closed")) is Delivery.Refused)
        assertTrue(classify(edit, ApiException(404, "Not found")) is Delivery.Gone)
        assertEquals(Delivery.Ok(), classify(delete, ApiException(404, "Not found")))
        assertEquals(Delivery.Refused("That time has passed"), classify(edit, ApiException(400, "That time has passed")))
        assertTrue(classify(edit, ApiException(502, "Bad gateway")) is Delivery.Unreachable)
        assertTrue(classify(edit, ApiException(500, "Oops")) is Delivery.Unreachable)
        assertTrue(classify(edit, IOException("No route")) is Delivery.Unreachable)
    }
}
