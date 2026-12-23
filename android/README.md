# Kemiri Assistant for Android

A native Android client for Kemiri Assistant, next to the web app in `../web`:
chats with streaming markdown, tool calls, a codemode script's nested calls,
a subagents panel and widget cards, model and effort,
images and dictation, scheduled tasks, the Obsidian notes, and push
notifications. Kotlin and Jetpack Compose, drawn to look like the web app.

## Toolchain

| Piece                 | Version    | Where                                         |
| --------------------- | ---------- | --------------------------------------------- |
| Android Gradle plugin | 9.4.1      | `gradle/libs.versions.toml`                   |
| Kotlin (built-in)     | 2.4.20     | `gradle/libs.versions.toml`                   |
| Compose BOM           | 2026.09.00 | `gradle/libs.versions.toml`                   |
| Gradle                | 9.8.0      | `gradle/wrapper/gradle-wrapper.properties`    |
| JDK                   | 21         | `flake.nix`                                   |
| SDK platform          | 37.0       | `flake.nix`, `compileSdk` / `targetSdk`       |
| Build tools           | 37.0.0     | `flake.nix`, `buildToolsVersion`              |
| minSdk                | 31         | `app/build.gradle.kts` (Android 12)           |

AGP 9 compiles Kotlin itself, so there is no `org.jetbrains.kotlin.android`
plugin. It bundles Kotlin Gradle plugin 2.2.10; the Compose compiler plugin at
`kotlin` in the catalog raises it to that version, so keep the two in one
entry.

## Design

The app copies the web app's look rather than Material's defaults:

- `ui/theme/` holds the web's tokens (`layout.css`): colors for light and
  dark, the accent gradient, and CSS-exact linear and radial gradients.
- Fonts are the web's, as variable TTFs in `res/font/`: Inter and JetBrains
  Mono (SIL OFL, see `../licenses/`), with Inter's `cv11`, `ss01` and `ss03`.
  Sizes follow the web in dp and sp, 1 rem being 16.
- Icons are Lucide, generated from the copy the web app bundles by
  `node scripts/lucide.mjs` into `ui/icons/LucideIcons.kt`; add names there.
- UI text comes from the web's Paraglide messages: `node scripts/strings.mjs`
  writes `values{,-ro}/strings_web.xml`. Android-only strings go in
  `strings.xml` (both languages); a web message with the same key is skipped,
  so the Android wording wins.
- Markdown renders like the web's `.md` (`ui/markdown/`): commonmark-java
  with GFM, footnotes, GitHub alerts and `$`/`$$` math, the web's streaming
  fixes (unclosed syntax, half-written tables), code highlighted by
  [tm4e](https://github.com/eclipse/tm4e) with Shiki's own grammars and
  Catppuccin themes, math by JLaTeXMath, and Mermaid diagrams by the same
  mermaid.js in a small WebView. `node scripts/web-assets.mjs` copies the
  grammars and themes from the web app into `assets/`, rewriting the
  lookbehinds tm4e's regex engine rejects; the build copies mermaid.js from
  `../web/node_modules` (run `bun install` there first, or
  diagrams show as source). Only `data:` images show in place; others show as
  links, and the Mermaid WebView loads nothing from the network, so a reply
  cannot send data out as it shows (see "Untrusted content" in the web app's
  README).
- Widget cards (`ui/widgets/`) port the web's weather and train cards and
  their tiles one to one, from the same `details.widgets` data. Folding and
  unfolding morphs each between tile and card with shared bounds, as the
  web's view transition does. To add a card, add its type to `WIDGET_TYPES`
  (`data/Tools.kt`) and its two faces to `REGISTRY` (`ui/widgets/Widgets.kt`).
- Debug builds have dev pages like the web's `/dev/markdown` and
  `/dev/widgets`, with the same samples (`scripts/web-assets.mjs` copies them):
  `adb shell am start -n dev.kemiri.assistant/.dev.DevActivity --es page widgets --es set trains`.
- Glass surfaces blur what is behind them with
  [Haze](https://github.com/chrisbanes/haze): the aurora and the screen are
  its sources, so a surface in the screen blurs the aurora, as
  `backdrop-filter` does on the web, and sheets over it blur everything.

## Server

The app talks to the Kemiri Assistant web app's server, over its JSON API and event
stream (see "JSON API" in `../web/README.md`). A build can carry a
default server address from the Gradle property `kemiri-assistant.server`: pass it with
`-Pkemiri-assistant.server=…`, set it in `gradle.properties`, or put it in the
gitignored `local.properties` at the root of this directory:

```properties
kemiri-assistant.server=https://kemiri-assistant.example.com
```

With none, the build has no default: pairing a phone sets the address, and
Settings shows the one it uses now. The phone must be able to reach that
address (a tailnet, a LAN name, or a public HTTPS URL), and the server's
description (`/.well-known/kemiri-assistant`) names the others it answers at.

The catalog it fetches on start carries the server's time zone
(`KEMIRI_ASSISTANT_TIME_ZONE`): tasks, reminders and check-ins are read and shown in
that zone, not the phone's (`Schedule.kt`), so a schedule set on one device
means the same time on all of them.

## Pairing

Every route on the server is private (`../docs/AUTH.md`), so a phone gets in
by pairing: a one-use link the server makes, with a link to it shown as a QR
code. There is no password.

- **The link** is `<scheme>://pair?server=<route URL>&id=<server id>#token=<token>`
  (the scheme is `pairScheme` in `app/build.gradle.kts`, which also makes the
  manifest's intent filter, so renaming the project changes it there alone).
  The phone's camera opens it, and the pairing screen (`ui/auth/PairScreen.kt`)
  takes a pasted one.
- **TLS is the boundary, not the id.** The id in a description is public, so
  the id check catches a mistake rather than an impostor. Only `https` routes
  whose certificate the platform validated are trusted (`data/Trust.kt`): a
  link whose `server` is plain http or the phone itself is refused before
  anything is sent, and a description's `http` and `loopback` routes are
  dropped. A debug build takes `http` to the emulator's host (`10.0.2.2`) and
  nothing else, which is how it reaches a development server.
- **The check before the token.** The link's route is asked for its public
  description, `GET /.well-known/kemiri-assistant`, which must carry the link's id;
  only then is the token sent, to `POST /api/auth/pair`
  (`data/Pairing.kt`, `AssistantApi.exchange`). A route that answers as another
  server never sees it, and routes are learned only from a description read
  over a route already trusted.
- **The session** is what the exchange answers in the `set-auth-token` header.
  It goes in DataStore (`data/Session.kt`, its own `session` file), left out of
  cloud backup and device transfer by `res/xml/data_extraction_rules.xml` and
  `backup_rules.xml`.
- **The server's routes** are kept with its id (`data/Routes.kt`,
  `Settings.activeServer`), refreshed on each connection: the app asks each
  trusted known route for its description and takes the first that answers
  with the right id, keeping the description's trusted routes. A `401` ends
  the session; a connecting route is what keeps it alive and what `Settings`
  shows.

`AssistantApi` sends the session as `Authorization: Bearer` from one OkHttp
interceptor, so every call to the server has it, the event streams and the
artifact WebView's page files included: the WebView loads a local origin the
app serves itself (`ui/artifacts/ArtifactWebView.kt`), so a page's own requests
come through `AssistantApi.resource` and need no cookie. The header goes to the
paired server's routes (scheme, host and port) and nowhere else
(`data/Origins.kt`): the same client loads images from any host a reply or a
widget names (Coil is built on it), and those carry no session, nor does their
401 end it. Replies read aloud from the server (`BearerHttp` in `speech/`)
decide per opened URL the same way.

A `401` on a request that carried the session means the server ended it
(revoked in Settings on another device, or expired). The app shows the pairing
screen again and keeps everything: the notifications outbox pauses with its
batches in place, and the offline queue waits for the session rather than
dropping what the user did. Pairing again re-registers push and the background
sync, whose tokens the server deleted before auth, and syncs.

Settings → This device lists your signed-in browsers and phones
(`GET /api/devices`) and revokes one (`DELETE` `{ "id" }`); this phone signs
out instead, which also unregisters its push token and sync nudge.

## Location

As on the web, the settings page has a switch to send the phone's position
with each message (see "Location" in the web app's README). Android asks
for the permission with the first message; while the app is in the
foreground, the platform's fused provider is watched, so a message rarely
waits for a fix (`data/Location.kt`). Refused, the switch offers Android's
app settings, where it can be allowed again.

## Push notifications

The standard APK includes UnifiedPush, not Firebase. To receive finished
replies, guard questions and reminders:

1. Install and open ntfy (the F-Droid build works). Allow notifications
   and tap **Fix now** to let ntfy listen in the background if prompted.
   Leave **⋮ → Settings → Enable UnifiedPush** on. No topic is needed.
2. In the paired assistant, enable **Settings → This device → Notify this
   device**, then tap **Allow**. Wait for the confirmation notification.
   **Send notifications** is a different setting that forwards notifications
   from other apps.
3. If setup fails, open ntfy again and retry. The app reuses its saved
   distributor or takes the first installed distributor. Keep just the desired
   one enabled when setting up. The distributor and server must both be online.

For a private ntfy server, set `PUSH_ORIGINS=https://push.example.org:8443`
in the server's environment and restart Kemiri. Use the same HTTPS origin
in ntfy under **⋮ → Settings → Default server → Service URL → Save** before
turning on notifications. Both hosts must trust its certificate. The default
`https://ntfy.sh` requires no server configuration.

[UnifiedPush](https://unifiedpush.org/developers/intro/) uses Web Push.
The [Android connector](https://unifiedpush.org/developers/spec/android/)
generates the encryption keys and decrypts notifications (RFC 8291). Kemiri
rejects unencrypted messages. The server signs with VAPID (RFC 8292),
which some distributors require and others ignore. The push provider can
still see timing, size and routing metadata, not message content.

### Optional Firebase build

1. In the Firebase console, choose Project settings → General → Your apps →
   Add app → Android. Register `dev.kemiri.assistant` in the same project.
   Download its `google-services.json` and put
   it at `app/google-services.json` (gitignored). The build applies the
   Google Services plugin only when the file is there.
2. On the server, point `FIREBASE_SERVICE_ACCOUNT` at the project's service
   account key (see "Notifications" in the web app's README).

With both configured, the app prefers FCM. Only these private builds link
Firebase and include its provider and service. FCM data messages do not
have UnifiedPush's end-to-end encryption. The separate background sync
nudges still need FCM. The shared notices list optional dependencies too.

### Notification actions

Notifications are one per chat for a reply, replaced by the next and cleared
when the chat opens, and one per pending question (tag
`chat:<id>:q:<request>`), so several questions do not replace each other.
Tapping one opens the chat.

A finished reply has a Reply action (`ReplyReceiver` in `push/Push.kt`): what
is typed or dictated goes to the chat, queued after a run that is going, and
the notification shows it under the assistant's message ("Sending…", "Sent", or why
it failed, with Reply again) until the assistant's answer replaces it. This is how
check-ins are answered without opening the app. When the chat is answered on
another device, the server's `clear` message takes the notification away.

A question from the guard ("Command checks" in the web app's README) comes
with what the call does and why it asks, and Allow and Don't allow
(`QuestionActionReceiver`), which answer it as its dialog would. Each pending
question has its own notification and its own two answers, so Allow or Don't
allow on one leaves the others alone; answering it clears only its own
notification, and opening the chat clears them all. On the lock
screen it only says that a question waits, and Allow asks to unlock the
phone first; Don't allow does not. When the question had closed, the
notification says so; when answering fails, it keeps its buttons and says
why. A question answered or closed elsewhere takes the notification away.

## Offline

What the app shows works without the network, as on a train (the plan and
what is left: `../docs/OFFLINE.md`; the server's side: "Offline" in the web
app's README). `offline/Offline.kt` keeps, per server, the datasets the
server hands out (chats' list, reminders, tickets, notifications,
check-ins, tasks, notes, settings), a copy of every chat changed or opened
here in the last month, and the images and PDFs they name
(`OfflineStore`, files under `files/offline/<host>-<port>/`). Screens read
it and only ask for a sync, so they look the same online and offline;
while the server is out of reach, a line under the header (and at the
bottom of the drawer) says so and since when.

- **Syncing.** At start, when the app comes to the front, when the network
  comes back, when a screen opens or polls, every 15 minutes in the
  background (`SyncJob`, with a network), and after the server's nudge: a
  data message that shows nothing (`type: sync`), for which the install
  registers its FCM token at `/api/sync/devices`. `GET /api/sync` says
  which datasets changed; only those are fetched (`If-None-Match`, 304s),
  notifications and reminders as what changed since (reminders with the
  ids deleted since, keeping every pending one and the newest 500 of the
  history, or all of it when none or far behind), and chats' copies as
  their revision changes. Out of reach, it
  tries again with the backoff of the
  notifications' outbox. Settings → This device → Offline copy says how
  much is kept and when it last synced, with Sync now.
- **Chats.** A chat opens from its copy at once and turns live when its
  event stream connects; offline it stays the copy, and the header says
  Offline. A codemode script's nested calls are drawn under its card,
  live from the stream (`tool_execution_*` with `parentToolCallId`) and
  from the copy's `nestedCalls`; the one a guard asks about is marked as
  waiting. Guard questions show, but their buttons wait for the network,
  saying so: a late Allow is what the guard exists to prevent. Images
  come from the copy (`rememberMedia`), and open full screen in the app.
- **Subagents.** A chat's background children draw in a panel above the
  composer (`ui/chat/SubagentsPanel.kt`), where the `subagents` widget
  lines used to: each child's title, model, status, working time and
  current tool, expanding to its task, activity, result and error. The
  child a guard question waits on is marked "Waiting for you", and the
  guard dialog names it (`guard_from_subagent`). The panel replaces the
  `subagents` widget lines once the server sends structured state; the
  lines stay for an older server. Online only, a child's own transcript
  opens read-only from
  `GET /api/sessions/<id>/subagents/<childId>/transcript`; the offline
  copy carries the same children (`ChatTranscript.subagents`), without
  the transcript. A finished child's result message draws as "Subagent
  results" (`SUBAGENT_RESULTS`), not a puzzle icon.
- **Search.** The drawer searches the chats' names and what they say
  (the user's and the assistant's words, not tools' output), without diacritics,
  with the line it matched; Reminders, Phone notifications and Notes
  search the phone's copies the same way (`offline/Views.kt` does the
  server's queries on the phone). The notes' filter finds what notes say,
  not only their names.
- **Reminders go off from the phone** (`ReminderAlarms`): an exact alarm
  for each reminder set in the copy (`USE_EXACT_ALARM`), set again after a
  restart, showing the notification the server's push would, with Snooze
  and Done (which still need the server). The server still pushes, and
  says which time the push is for (`at`): each reminder shows once at
  each time, from whichever comes first. One whose time passed less than
  12 hours ago while the phone was off rings when it looks again.
- **Changes made offline** go through one door, `Offline.submit`: sent at
  once when the server is in reach and nothing waits before it (a refusal
  shows as before), otherwise queued (`ChangeQueue`, a file with the
  images of queued messages beside it) and shown as done at once, as the
  server will do them (`offline/Overlay.kt`). The queue goes in order,
  before anything is fetched, whenever a sync runs (`Sender`). Each change
  carries what the server needs to take it late, maybe twice, maybe over
  another change (see "Offline" in the web app's README): a `clientId`,
  when it was made, and what it was made on.
  - Messages, in a chat or a chat started offline (known as `local-…`
    until the server makes it, then that chat), show faded under the
    transcript, saying when they were written; the model is told too.
    Reply on a notification queues the same way.
  - Reminders: setting, accepting, moving, snoozing, marking done,
    cancelling and clearing, from the page, the editor or the
    notification; changed rows say "Changed offline", and their alarms
    follow at once. Drafting by the assistant still needs the server.
  - Tasks (made, changed, paused, deleted), a chat's tags, model and
    effort, deleting a chat, and Settings → Models, Check-ins and
    Reminders.
  - Dictation recorded offline is kept (`VoiceNotes`) and written out
    when the server is back, into the composer it was recorded in, to read
    over before sending.
- **What needs you.** A change that met another made elsewhere, one on
  something deleted elsewhere, or one the server refused waits on a list
  (`NeedsYouSheet`, in the drawer while there is one, and a notification
  when the app is not on screen): what the user did and when, what
  happened, and Keep mine / Keep theirs (made again over the item as it is
  now), Set it again, Send in a new chat, Try again or Let it go. Changes
  after one waiting there still go.

## Replies read aloud

Every reply has a read-aloud button beside copy, and a reply still being
written has one under it: play, then pause, stop and speed (1× to 2×, and
0.75×, remembered), as on the web (the plan: `../docs/VOICE.md`; the server's
side: "Speech" in the web app's README). Starting to dictate stops it.

- **In the background.** `speech/SpeechService` is a Media3
  `MediaSessionService` with ExoPlayer, so a reply goes on playing with the
  screen locked or the app in the background, with its notification, the
  lock screen's controls, headset buttons and Bluetooth; unplugging the
  headphones pauses it. The notification and the lock screen have Stop
  beside pause, which cancels the reply. `SpeechPlayer` is the app's side:
  one reply at a time, through a `MediaController`.
- **From anywhere in the app.** While a reply is read, every screen but its
  chat shows a bar under the header (`SpeechBar`) with the chat's name,
  which opens it, pause or resume, and stop. The session is exported, as the
  system's controllers need, so a reply is asked for by its chat and turn
  alone and the service makes the address; other apps may only play,
  pause and stop.
- **While it is written.** The audio is the server's Ogg Opus stream,
  which ExoPlayer plays as it grows; playback starts on half a second of
  it, and waits up to 90 s for more while the model writes.
- **Offline.** Once the server kept a reply whole, the phone keeps it with
  the chat's copy (`speech/<chat>/<turn>.ogg` in `OfflineStore`), played to
  the end or not, and lets it go with the chat. A kept reply plays from
  there, online too; offline, the button of one not kept is disabled.

## Tickets

The train tickets bought with the assistant (the server's tickets app) are on the
Tickets screen (the drawer), from what the phone keeps offline (see
Offline), so they show on a train without signal; they are got again at
start, on the screen, and when a chat shows a paid ticket the phone does
not have (`tickets/TicketKeeper.kt`). A ticket's card shows its first code;
"Show to the conductor" shows all of them full screen, black on white, the
screen at full brightness and kept on (`ui/widgets/train/Codes.kt`), and
PDF shows the operator's PDF in the app from the phone's copy
(`ui/components/PdfViewer.kt`, with "Open with…" for another app). Codes are
drawn with ZXing (`QrCode.kt`).

Half an hour before each departure an alarm (`TicketAlarmReceiver`, set again
after a restart by `TicketBootReceiver`) shows a notification with the train,
the time and the first code, from the phone's copy: it needs no network. It
shows on the lock screen, as a ticket is shown in a hurry and says nothing
private; tapping it opens the codes full screen.

## Phone notifications

The settings page can send the notifications this phone shows to the
server's notifications app (see "Apps" in the web app's README), for the assistant
to search and for the page listing them (the phone in the chat list):

- "Send notifications" is off until turned on. Turning it on opens Android's
  notification access for Kemiri Assistant; installed from a file rather than with
  `adb install`, Android greys it out until App info → ⋮ → "Allow restricted
  settings".
- `phone/NotificationListener.kt` reads each notification, a chat's messages
  one by one (`MessagingStyle`), and how it left (opened, dismissed, …).
  `shouldSend` skips Kemiri Assistant's own, the system's, ongoing ones (media,
  navigation, downloads) and group summaries. Android 15 and later hide
  one-time codes from listeners like this one.
- `phone/PhoneNotifications.kt` queues them in a file (`Outbox`, at most 5000,
  surviving restarts) and sends batches, retrying with a growing wait (15 s
  up to 15 min) and at once when the network or the server address changes.
  The server ignores what it already has, so resending is harmless. Turning
  it off drops what waits.
- Access is not enough: some phones (ColorOS) stop the listener and Android
  does not bring it back, so nothing comes while all looks well.
  `PhoneNotifications.check` notices (the listener says when it connects and
  goes) and reconnects it: it waits for Android, then asks with
  `requestRebind`, then flips `ListenerNudge`, a component that does nothing,
  since any change to the app's components makes Android bind its listeners
  again. Never the listener's own component: while it is off, Android takes
  the notification access away. It runs when the app starts or comes to the
  front, when the listener goes, and every 15 minutes (`ListenerWatchdog`, a
  job that survives restarts), and each time tells the server how the
  listener is (connected, disconnected, no access, off), so the web page can
  say when the phone went quiet. Settings and the notifications page say it
  too, with a button to try again. On ColorOS, also allow Kemiri Assistant to
  auto-launch and run in the background.
- The notifications page starts with what the server's triage suggests from
  them (`ui/phone/Proposals.kt`, "Notification triage" in the web app's
  README): reminders to accept, at their time or another picked with the
  date and time dialogs, or to dismiss; reminders set, to cancel; and the
  switch that turns suggestions off. A push about new suggestions or a
  reminder going off opens this page (`notifications`).

To try it on the emulator, with a server on this machine at port 5199:

```sh
adb -s emulator-5554 reverse tcp:5199 tcp:5199   # the app's server: http://127.0.0.1:5199
adb -s emulator-5554 shell cmd notification allow_listener \
  dev.kemiri.assistant/dev.kemiri.assistant.phone.NotificationListener
adb -s emulator-5554 shell "cmd notification post -S messaging --conversation Group \
  --message 'Contact A:Ready at 8?' --message 'Contact B:Bringing drinks' -t Group wa1 x"
```

(`10.0.2.2` did not reach the host here; `adb reverse` does.)
`adb -s emulator-5554 shell cmd jobscheduler run -f dev.kemiri.assistant 1`
runs the watchdog now.

## Licences

The libraries and assets the app ships carry their notices: Settings → About →
Open-source licences lists them, each license's full text included, with the
obligations the LGPL, MPL, EPL, OFL and JLaTeXMath's GPL-with-Classpath-Exception
add. The screen reads `app/src/main/assets/third-party-notices.json`, which
`node scripts/notices.mjs` at the repository root generates from Gradle's
resolved release runtime classpath and the assets bundled (fonts, Shiki's
grammars and themes, mermaid.js with elkjs, Lucide's icons, JLaTeXMath's fonts);
the license texts live in `../licenses/`. Rerun the generator when dependencies
change; `--check` fails when the file is stale. The same script writes the
repository's `THIRD-PARTY-NOTICES`, which also covers the web app.

## Environment

The Android SDK, emulator, API 37 system image and JDK come from the flake's
devShell, loaded by direnv:

```sh
direnv allow       # once; afterwards entering the directory loads the shell
```

That sets `ANDROID_HOME` and `JAVA_HOME` and puts `adb`, `sdkmanager`,
`avdmanager` and `emulator` on the `PATH`. The SDK is read-only in the Nix
store, so Gradle cannot install packages into it: when you change
`compileSdk` or `buildToolsVersion`, change `flake.nix` to match. Update the
SDK with `nix flake update`.

### Without Nix

The flake only provides the toolchain; nothing in the build needs Nix.
Install JDK 21 and an Android SDK with platform 37 and build-tools 37.0.0
(Android Studio's SDK Manager installs both), then point Gradle at the SDK.
Either export `ANDROID_HOME`, or set `sdk.dir` in the gitignored
`local.properties` at the root of this directory:

```properties
sdk.dir=/home/you/Android/Sdk
```

Set `JAVA_HOME` too if `java -version` is not 21. The Gradle wrapper
downloads Gradle 9.8.0 itself; the commands below are the same.

## Build and run

```sh
./gradlew assembleDebug       # app/build/outputs/apk/debug/app-debug.apk
./gradlew installDebug        # onto the connected phone or emulator
./gradlew lint
./gradlew connectedDebugAndroidTest
```

A phone needs USB debugging on; `adb devices` should list it as `device`.

For an emulator, create the AVD once, then start it:

```sh
avdmanager create avd -n kemiri-assistant -k "system-images;android-37.0;google_apis;x86_64" -d pixel_9
emulator -avd kemiri-assistant
```

The emulator's vCPU threads hang and it exits if the host kernel has fallen
back to the HPET clocksource. On one dev machine that happened under heavy
load until its boot configuration set `tsc=reliable`; check with
`cat /sys/devices/system/clocksource/clocksource0/current_clocksource`, which
should print `tsc`.

## Release signing

A release build is signed with the key named by `keystore.properties` at the
root of this directory. That file and the keystore are gitignored: keep them
out of the repository and out of backups.

```properties
storeFile=release.jks
storePassword=…
keyAlias=…
keyPassword=…
```

`storeFile` is relative to this directory (an absolute path works too). Make
the key once with `keytool -genkeypair -v -keystore release.jks -alias kemiri-assistant
-keyalg RSA -keysize 4096 -validity 10000`, then fill in the same alias and
passwords. Without `keystore.properties`, `assembleRelease` leaves the APK
unsigned; debug builds use the debug key as usual.
