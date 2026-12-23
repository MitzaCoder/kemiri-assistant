package dev.kemiri.assistant

import android.Manifest
import android.content.Intent
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import dev.kemiri.assistant.data.PairLink
import dev.kemiri.assistant.push.Bell
import dev.kemiri.assistant.push.Push
import dev.kemiri.assistant.ui.phone.PhoneNotificationsScreen
import dev.kemiri.assistant.ui.App
import dev.kemiri.assistant.ui.AppViewModel
import dev.kemiri.assistant.ui.Features
import dev.kemiri.assistant.ui.Route
import dev.kemiri.assistant.ui.SettingsSection
import dev.kemiri.assistant.ui.chat.AttachButton
import dev.kemiri.assistant.ui.chat.AttachmentStrip
import dev.kemiri.assistant.ui.chat.ComposerExtras
import dev.kemiri.assistant.ui.chat.VoiceControl
import dev.kemiri.assistant.ui.chat.onAttending
import dev.kemiri.assistant.ui.chat.rememberVoiceInput
import dev.kemiri.assistant.ui.notes.NoteScreen
import dev.kemiri.assistant.ui.notes.NotesScreen
import dev.kemiri.assistant.ui.tasks.TasksScreen
import kotlinx.coroutines.launch

/** AppCompat for its per-app language switch; everything else is Compose. */
class MainActivity : AppCompatActivity() {
    private val vm: AppViewModel by viewModels()
    private val locationPermission = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        app.location.onPermission(it.values.any { granted -> granted })
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        onAttending = { id -> app.push.clearChat(id) }
        app.location.askPermission = {
            locationPermission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
        }
        if (savedInstanceState == null) open(intent)
        setContent {
            App(
                vm,
                Features(
                    composer = ComposerExtras(
                        attachments = { AttachmentStrip(it) },
                        leading = { state, model -> AttachButton(state, model) { ref -> vm.findModel(ref)?.input?.contains("image") == true } },
                        voice = { state -> VoiceControl(rememberVoiceInput(app.api, app.settings, state)) },
                        locate = { app.location.current() },
                    ),
                    tasks = { vm, chrome -> TasksScreen(vm, chrome) },
                    notes = { vm, chrome, path -> if (path == null) NotesScreen(vm, chrome) else NoteScreen(vm, chrome, path) },
                    bell = { Bell(app.push) },
                    push = app.push,
                    bellError = { app.push.error },
                    location = app.location,
                    phone = app.phoneNotifications,
                    phoneNotifications = { vm, chrome, highlight -> PhoneNotificationsScreen(vm, chrome, app.phoneNotifications, highlight) },
                ),
            )
        }
    }

    // Watched while the app is seen; the permission may have changed in Android's settings meanwhile.
    override fun onStart() {
        super.onStart()
        app.foreground = true
        // A distributor may have been installed, or the language or permission changed.
        app.push.sync()
        app.location.onForeground(true)
        // Opening the app is a chance to bring back a listener Android dropped.
        app.scope.launch { app.phoneNotifications.check() }
        // And to bring what the phone keeps up to date.
        app.offline.request()
        // A new connection is a chance to ask the paired server's routes which of
        // them answers here, and to keep the description's routes (AUTH.md).
        app.scope.launch { app.routes.refresh() }
    }

    override fun onStop() {
        super.onStop()
        app.foreground = false
        app.location.onForeground(false)
    }

    override fun onDestroy() {
        super.onDestroy()
        if (!isChangingConfigurations) app.location.askPermission = null
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        open(intent)
    }

    /**
     * A tapped notification: `c/<id>` opens the chat, `tasks` the tasks page,
     * `reminders?id=<id>` the reminders with that one shown, `tickets?order=<id>`
     * that ticket's codes, `notifications` the phone's notifications, `needs-you`
     * the changes made offline that wait for the user.
     *
     * A pairing link the phone's camera opened from the server's QR code
     * (`kemiri-assistant://pair?...`, `AUTH.md`) is exchanged for a session instead, and
     * shows the pairing screen while it is.
     */
    private fun open(intent: Intent?) {
        intent?.dataString?.let(PairLink::parse)?.let { link ->
            vm.pair(link)
            return
        }
        val url = intent?.getStringExtra(Push.EXTRA_URL) ?: return
        when {
            url.startsWith("c/") -> vm.navigate(Route.Chat(url.removePrefix("c/")))
            url == "tasks" -> vm.navigate(Route.Tasks)
            url.startsWith("reminders") -> vm.navigate(Route.Reminders(url.substringAfter("id=", "").toLongOrNull()))
            url.startsWith("tickets") -> vm.navigate(Route.Tickets(url.substringAfter("order=", "").toLongOrNull()))
            url == "notifications" -> vm.navigate(Route.PhoneNotifications())
            url == "needs-you" -> vm.needsYouOpen = true
            url.startsWith("settings") -> vm.navigate(Route.Settings(SettingsSection.of(url.substringAfter("settings/", ""))))
        }
    }
}
