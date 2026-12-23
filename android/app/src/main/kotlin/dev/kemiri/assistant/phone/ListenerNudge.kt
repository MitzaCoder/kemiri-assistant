package dev.kemiri.assistant.phone

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Receives nothing: [PhoneNotifications] turns it on and off so Android
 * binds the notification listener again (see `nudge`).
 */
class ListenerNudge : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = Unit
}
