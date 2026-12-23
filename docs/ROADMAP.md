# Roadmap

Ideas and open questions, not commitments. Section numbers are stable for cross-references.

## 1. Notification triage: what is left

Done and running (see "Notification triage" in `web/README.md`):
the contained trust kind, the triage run with the GLiNER pre-filter,
reminder proposals, the page on the web and Android, pushes; editing a
suggestion or a reminder set (by hand or by telling the assistant), reminders set
by hand from a notification with a drafted text and time, and neighbours
from the same app folded into one row. Left:

- **More proposal kinds**, each with its store (a reminder is a
  suggestion in the reminders app; a list item would be one in a lists
  app), a contained `propose_*` tool in `TRIAGE_TOOLS`, what accepting
  runs, and both UIs: an item on a list (needs a lists store: an app, not the
  vault), a reminder at a place (section 3), a calendar event (no calendar
  yet). Never one that sends anything.
- Evaluate triage with more synthetic examples, including Romanian and attempted prompt injection.

## 1b. Command checks: what is left

- **A report to act on.** Each decision is a `kemiri-assistant-guard` custom entry in
  the chat's session (`GuardRecord` in `guard.ts`). Build a way to read them
  across chats into a report the user can act on: how often each outcome,
  rule and checker verdict came up, what the user answered to what the
  checker flagged, the slow checks, the commands that went to the checker
  most (candidates for `READ_ONLY_SCRIPTS` or the read-only programs).
  The report is the user's to read: it shows commands, which are chat
  content.
- **Try tickets on a real purchase**: the codes on the card and full
  screen, the PDF, the Tickets screen offline and the notification before
  departure. `irc orders` downloads the PDF of upcoming paid orders into
  `~/.cache/irc/orders/`.
- **Try the approval prompt on a real phone** (check the
  explanation, Allow and Don't allow, private on the lock screen, Allow only
  unlocked; tested in unit tests only, as the emulator has no Firebase).

## 2. Authentication

Single-owner pairing is built. See `AUTH.md` for the rules.

## 2b. Check-ins

Built ("Check-ins" in `web/README.md`). Left: see how it does in real use (the questions, the
good moments, the adaptive shifts), and Reply from a notification on a real
phone, which the emulator could not try without Firebase. The ideas
waiting on missing pieces (location, calendar, contacts, …) are in the
table at the end of `CHECKINS.md`: when a piece from sections 3–5 lands,
check it.

## 3. Place reminders

"Remind me when I'm at Lidl" needs geofencing on Android (the app only
watches location while in the foreground today, `data/Location.kt`), a
place store (named places with coordinates), and the reminder firing on the phone. Time
reminders work with scheduled tasks already.

## 4. More phone data

Same pattern as notifications: an app per source, its own SQLite file, the
Android side sending, a tool declared read-only and, for text others wrote,
untrusted. Roughly in order of value:

- SMS/MMS (`READ_SMS`; RCS chats are only in notifications), contacts
  (`READ_CONTACTS`, the user's own data: trusted), call log, calendar.
- Location history (`ACCESS_BACKGROUND_LOCATION`), activity recognition,
  Health Connect, connected Bluetooth/Wi-Fi ("home", "car").
- Usage stats (foreground app timeline).
- Screen content: the accessibility service, or better the default
  digital-assistant role (screen structure + screenshot on long-press).
  Anything read from the screen is untrusted.
- Actions (reply via notification action, send SMS, taps): only behind the
  guard's confirmation, never as contained tools.

## 5. Other apps

Workouts, meals / foods with nutrition and price, budget. The user's own
data, so their tools are trusted; writes still ask in an untrusted chat.
Grow the app structure (`AssistantApp`) only as these need it.

## 6. Offline mode

Android and desktop web cache recent chats and app data. Changes queue
until the network returns. See `OFFLINE.md` for the sync contract.
New apps declare their offline dataset in `AssistantApp` and submit changes
through `offline.submit` (web) or `Offline.submit` (Android).

## 7. Voice

Optional speech playback is available on web and Android. See `VOICE.md`.
Hands-free conversation is an idea for Android, not a current feature.

## 8. Compaction

On since 2026-10-07 with pi's own (`agent/settings.json`: a summary
replaces the older messages once a chat nears the model's context; 32k
tokens kept for the reply, the models' `maxTokens`). The user wants a
better one of the assistant's own later; nothing is designed yet. The guard's
taint survives compaction (`taintOf` reads the whole branch, tested in
`untrusted.spec.ts`): keep it so.

## 9. Surviving a server restart

Postponed by the user on 2026-10-07. A process restart (vite dev restarts
on edits) loses what is only in memory:

- a reply being written vanishes, with no push or failure notice, and a
  tool call waiting on the guard's question is left without a result;
- a new chat before its first reply (pi writes the file only then);
- a scheduled task stays `running` (`tasks/scheduler.ts`), a check-in
  `sending` until its 10-minute timeout.

The fix in the current stack: on start, mark interrupted chats with a note
and a push, keep a pending guard question so it can be asked again, reset
stuck tasks and check-ins at once, and write a new chat's file when it is
created. pi-durable (`@earendil-works/pi-durable`, 2026-10-01) does this
by design but is a different harness, not an upgrade: see `DECISIONS.md`.

## 10. Artifacts

Built on 2026-10-08: pages the assistant builds and keeps, on the web and
Android. The decisions, the design, what is done and what is left are in
`ARTIFACTS.md`.
