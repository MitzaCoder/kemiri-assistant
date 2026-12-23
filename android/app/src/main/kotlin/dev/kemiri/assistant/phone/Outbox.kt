package dev.kemiri.assistant.phone

import dev.kemiri.assistant.data.WireJson
import java.io.File

/**
 * Events waiting to reach the server, one JSON line each in [file], so
 * they survive the app being killed and the phone being offline. At most
 * [capacity] wait; past that the oldest go, as the server would soon
 * delete them anyway. Safe to use from several threads.
 */
class Outbox(private val file: File, private val capacity: Int = 5000) {
    private val lines = ArrayDeque<String>()

    init {
        if (file.exists()) {
            // A line cut short by a crash mid-write is dropped rather than blocking the rest.
            file.readLines().filter { line -> line.isNotBlank() && runCatching { decode(line) }.isSuccess }
                .takeLast(capacity).forEach(lines::addLast)
        }
    }

    val size: Int @Synchronized get() = lines.size

    @Synchronized
    fun add(events: List<NotificationEvent>) {
        if (events.isEmpty()) return
        for (event in events) lines.addLast(WireJson.encodeToString(NotificationEvent.serializer(), event))
        while (lines.size > capacity) lines.removeFirst()
        save()
    }

    /** The oldest [max] events, left in the box until [drop] says they arrived. */
    @Synchronized
    fun peek(max: Int): List<NotificationEvent> = lines.take(max).map(::decode)

    /** Removes the oldest [count] events, once the server has them. */
    @Synchronized
    fun drop(count: Int) {
        repeat(count.coerceAtMost(lines.size)) { lines.removeFirst() }
        save()
    }

    private fun decode(line: String) = WireJson.decodeFromString(NotificationEvent.serializer(), line)

    private fun save() {
        file.parentFile?.mkdirs()
        val tmp = File(file.parentFile, "${file.name}.tmp")
        tmp.writeText(if (lines.isEmpty()) "" else lines.joinToString("\n", postfix = "\n"))
        if (!tmp.renameTo(file)) {
            file.delete()
            tmp.renameTo(file)
        }
    }
}
