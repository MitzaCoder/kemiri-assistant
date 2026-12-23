package dev.kemiri.assistant.push

import android.content.Context
import dev.kemiri.assistant.app
import com.google.android.gms.tasks.Task
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

internal object Fcm {
    fun available(context: Context) = FirebaseApp.getApps(context).isNotEmpty()
    suspend fun token(): String = FirebaseMessaging.getInstance().token.await()
    suspend fun forget() = FirebaseMessaging.getInstance().deleteToken().await()
}

private suspend fun <T> Task<T>.await(): T = suspendCancellableCoroutine { c ->
    addOnSuccessListener { c.resume(it) }
    addOnFailureListener { c.resumeWithException(it) }
}

/** Receives FCM's data messages and new tokens. */
class AssistantMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        app.push.sync()
        app.offline.registerNudges(token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        receivePush(message.data)
    }
}
