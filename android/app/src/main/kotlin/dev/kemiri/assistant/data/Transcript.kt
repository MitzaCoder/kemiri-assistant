package dev.kemiri.assistant.data

import androidx.compose.runtime.Immutable

/** Display items built from pi messages (`web/src/lib/chat/transcript.ts`). */
@Immutable
sealed interface TranscriptItem {
    val key: String

    data class User(override val key: String, val message: UserMessage) : TranscriptItem

    /** Consecutive assistant messages (and their tool calls) between user inputs. */
    data class Turn(override val key: String, val messages: List<AssistantMessage>, val streaming: Boolean) : TranscriptItem

    data class Bash(override val key: String, val message: BashExecutionMessage) : TranscriptItem
    data class Custom(override val key: String, val message: CustomMessage) : TranscriptItem
    data class Summary(override val key: String, val message: SummaryMessage) : TranscriptItem
    data class System(override val key: String, val message: SystemMessage) : TranscriptItem
    data class OrphanResult(override val key: String, val message: ToolResultMessage) : TranscriptItem
    data class Unknown(override val key: String, val message: UnknownMessage) : TranscriptItem
}

/**
 * Groups messages into items. Tool results show inside the call that made
 * them (see [toolResults]), so only orphans appear on their own. Keys are
 * stable while streaming: a finished message keeps its turn's key.
 */
fun buildTranscript(messages: List<AgentMessage>, streaming: AssistantMessage?): List<TranscriptItem> {
    val items = mutableListOf<TranscriptItem>()
    val callIds = HashSet<String>()
    var turnIndex = -1
    var turnMessages = mutableListOf<AssistantMessage>()
    var seenSystem = false

    fun key(message: AgentMessage, i: Int) = "${message.role}-${message.timestamp}-$i"
    fun closeTurn() {
        if (turnIndex >= 0) {
            val turn = items[turnIndex] as TranscriptItem.Turn
            items[turnIndex] = turn.copy(messages = turnMessages.toList())
        }
        turnIndex = -1
        turnMessages = mutableListOf()
    }

    messages.forEachIndexed { i, message ->
        when (message) {
            is AssistantMessage -> {
                message.content.filterIsInstance<ToolCall>().forEach { callIds.add(it.id) }
                if (turnIndex < 0) {
                    items.add(TranscriptItem.Turn(key(message, i), emptyList(), false))
                    turnIndex = items.lastIndex
                }
                turnMessages.add(message)
            }
            is ToolResultMessage ->
                if (message.toolCallId !in callIds) items.add(TranscriptItem.OrphanResult(key(message, i), message))
            is SystemMessage -> {
                // The first system message is the base prompt; later ones are changes worth noting.
                if (seenSystem && (message.toolsAdded.isNotEmpty() || message.toolsRemoved.isNotEmpty())) {
                    items.add(TranscriptItem.System(key(message, i), message))
                }
                seenSystem = true
            }
            is UserMessage -> { closeTurn(); items.add(TranscriptItem.User(key(message, i), message)) }
            is BashExecutionMessage -> { closeTurn(); items.add(TranscriptItem.Bash(key(message, i), message)) }
            is CustomMessage -> if (message.display) { closeTurn(); items.add(TranscriptItem.Custom(key(message, i), message)) }
            is SummaryMessage -> { closeTurn(); items.add(TranscriptItem.Summary(key(message, i), message)) }
            is UnknownMessage -> { closeTurn(); items.add(TranscriptItem.Unknown(key(message, i), message)) }
        }
    }

    if (streaming != null) {
        if (turnIndex < 0) {
            // Same key the finished message will get, so the turn does not remount.
            items.add(TranscriptItem.Turn(key(streaming, messages.size), emptyList(), true))
            turnIndex = items.lastIndex
        }
        turnMessages.add(streaming)
        val turn = items[turnIndex] as TranscriptItem.Turn
        items[turnIndex] = turn.copy(messages = turnMessages.toList(), streaming = true)
        turnIndex = -1
    } else {
        closeTurn()
    }
    return items
}

/** Tool call id → its result, across the whole session. */
fun toolResults(messages: List<AgentMessage>): Map<String, ToolResultMessage> =
    messages.filterIsInstance<ToolResultMessage>().associateBy { it.toolCallId }

fun userText(message: UserMessage) = message.content.text()

fun assistantText(messages: List<AssistantMessage>): String =
    messages.flatMap { it.content }.filterIsInstance<TextContent>().joinToString("\n\n") { it.text }

data class SkillBlock(val name: String, val location: String, val content: String, val userMessage: String?)

private val SKILL = Regex("^<skill name=\"([^\"]+)\" location=\"([^\"]+)\">\\n([\\s\\S]*?)\\n</skill>(?:\\n\\n([\\s\\S]+))?$")

/** Mirror of pi's parseSkillBlock(): a `/skill:name` invocation expanded into the prompt. */
fun parseSkillBlock(text: String): SkillBlock? {
    val m = SKILL.find(text) ?: return null
    return SkillBlock(m.groupValues[1], m.groupValues[2], m.groupValues[3], m.groupValues[4].trim().ifEmpty { null })
}

data class TaskRun(val title: String, val id: String, val header: String, val prompt: String)

private val RUN = Regex("^(\\[Scheduled task \"([\\s\\S]*?)\" \\(id ([0-9a-f-]{36})\\), [^\\]]*\\])\\n\\n([\\s\\S]*)$")

/** A scheduled run's message (`src/lib/tasks/run-prompt.ts`): shown as its prompt under a label. */
fun parseTaskRun(text: String): TaskRun? {
    val m = RUN.find(text) ?: return null
    return TaskRun(title = m.groupValues[2], id = m.groupValues[3], header = m.groupValues[1], prompt = m.groupValues[4])
}
