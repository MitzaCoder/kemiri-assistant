package dev.kemiri.assistant.push

import android.content.Context

internal object Fcm {
    fun available(context: Context) = false
    suspend fun token(): String = error("FCM not built")
    suspend fun forget() = Unit
}
