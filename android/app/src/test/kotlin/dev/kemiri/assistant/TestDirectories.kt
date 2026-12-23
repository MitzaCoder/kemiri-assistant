package dev.kemiri.assistant

import java.io.File
import java.nio.file.Files
import kotlin.io.path.ExperimentalPathApi
import kotlin.io.path.deleteRecursively

// Each Gradle test worker owns one tree, even when workers run in parallel.
@OptIn(ExperimentalPathApi::class)
private val testRoot = Files.createTempDirectory("kemiri-android-").also { root ->
    if (System.getenv("KEEP_TEST_FILES") == "1") {
        System.err.println("Keeping test files in $root")
    } else {
        Runtime.getRuntime().addShutdownHook(Thread { root.deleteRecursively() })
    }
}

fun testDirectory(prefix: String): File = Files.createTempDirectory(testRoot, prefix).toFile()
