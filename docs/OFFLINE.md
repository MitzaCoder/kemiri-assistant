# Offline mode: the plan

What the web app and the Android app
show should work without the network: to read, and, where no model is
needed, to change, sent when the network is back. This file keeps the
decisions, the design and the order of work, and what is done.

## What was decided

- **Offline means no network at all**: a train, a plane, abroad. A train is
  the case to design for: the network comes and goes, sometimes for 20
  minutes at a time, so whatever waits must go out in a short window. The
  server being unreachable (Tailscale off, the dev server restarting) is
  the same case, as far as the apps can tell.
- **Android and desktop web**. Not the web on the phone;
  the phone has the app.
- **Chats from the last month** stay on the device, whole, with their images
  at full size, and so does an older chat opened on the device, for a month
  from then.
- **Messages queue.** One written offline goes when the server can be
  reached again; a chat can be started offline too. Guard questions are
  never answered offline: a late Allow is what the guard exists to
  prevent.
- **Reminders**: every action that needs no model works offline, and
  reminders go off from the phone itself, as tickets do.
- **When a change made offline meets another made elsewhere, the app asks
  the user** which to keep. This covers reminders, and every other edit to
  something that already exists.
- **Every screen that can work offline does**: chats, reminders, tickets,
  notes, tasks, phone notifications, check-ins, settings, and voice
  (recorded offline, transcribed when back, then left for the user to read
  over before it goes).
- **The phone syncs in the background**, so a chat never opened on it is
  there on the train.
- **Search works offline** (chats, reminders, notes, notifications).
- **No app lock, no wipe on revoke, no expiry** for now: the device copy is
  as safe as the unlocked phone or the laptop's browser profile. Revisit
  with `AUTH.md`.
- **The tickets app stays** on the server. It indexes tickets across chats:
  one row per order, the card with codes over the cart's, cancellations,
  expiry. It also keeps each ticket and its PDF past the chat's deletion
  (`tickets:<order>`), guarantees they are on the phone however the chat
  cache is trimmed, and gives the departure alarm a list rather than
  transcripts. What goes is `TicketKeeper`'s own file: tickets become one
  dataset of the general store, and the PDF is downloaded to the phone
  (today PDF opens `/api/media/…` in the browser, which fails offline).
- **Order**: Android reading everything, then Android changing things, then
  the web.

## Today

- Web: the chat routes skip SSR (`src/routes/(chat)/+layout.ts`), but the
  service worker caches only build output and static files, and a page load
  without the server gets `offline.html`. The layout awaits `getModels()`.
  Data comes from remote functions and the chat's SSE snapshot; the browser
  keeps none of it.
- Android: chats live in memory (`ChatState`, the three most recent in
  `AppViewModel`). Only tickets are kept (`tickets/TicketKeeper.kt`, a JSON
  file), and phone notifications wait in a file to be sent (`phone/Outbox.kt`).
- Reminders go off only from the server (the 30-second loop in
  `apps/reminders/index.ts`, then a push).
- Sizes on 2026-10-01: 56 chats, 25 MB of session files, 20 MB of it inline
  base64 images in three chats (median chat 45 KB); the vault 18 notes,
  2.5 MB; `apps/` 8 MB, most of it notifications.

## Design

### Server: sync

- `GET /api/sync` gives a version per dataset (`chats`, `reminders`,
  `tickets`, `notes`, `tasks`, `notifications`, `checkins`, `settings`,
  `models`); a device fetches only those that changed. Small datasets come
  whole; notifications (30 days of rows) come as the rows changed since a
  version plus the ids gone, and reminders as the rows changed since a
  version plus the ids deleted since (a counter each row takes, with a
  tombstone per deletion), a device keeping at most the newest 500 of the
  history; a device with no version, one the store never gave, or one
  farther behind than that gets the newest 500 plus every pending in a
  whole snapshot.
- Apps declare their dataset in `AssistantApp`, next to `tools`, and
  `apps.spec.ts` checks that every app with screens has one. The core's
  (chats, tasks, notes, settings, models) are registered beside them.
- `GET /api/sessions/:id/transcript` reads a chat from its session file
  without starting a pi session (no `LiveSession`, model or extensions,
  which the SSE snapshot needs), with an ETag. The chat list
  (`GET /api/sessions`, with `modified`) says which transcripts changed; a
  chat gone from the list is deleted on the device. The transcript's
  messages are those the snapshot shows (the current branch, with
  `withEndTimes`), except images: each moves into the media store
  (`chat:<id>`, content-hashed, so doing it again is harmless) and is
  replaced by its id, so text syncs without the images and each image is
  fetched once. It also carries the chat's subagents as a top-level
  `subagents` list (`SubagentInfo`, last write per child from the parent's
  `kemiri-assistant-subagents` records); a child's own transcript is online only, at
  `GET /api/sessions/:id/subagents/:child/transcript`.
- A nudge: a data-only FCM message (collapsible, no notification) when a
  dataset changes on the server (a reminder set in a chat, a ticket added,
  a task edited on the web), so the phone fetches it at once. FCM keeps it
  while the phone is offline. A finished run's push already names its chat.
- Writes take a client id, which the server keeps, so a write resent after a
  timeout happens once (as the notification events already do). An edit to
  something that exists also names the version it was made on (below).

### Conflicts

- The server applies an edit only if the item has not changed since the
  version it was made on; otherwise it refuses (409) with the item as it is.
- The device then asks: what the user did, what changed elsewhere and when,
  keep which. Until then the item shows as the server has it, marked as
  waiting for a decision, and a notification says so. Something deleted
  elsewhere asks too: bring it back with the change, or drop the change.
- Messages never conflict: they are appended.

### Chats

- Kept: every chat modified in the last 30 days, or opened on the device in
  the last 30 days, with its images; others leave the device.
- A chat reads the same offline: the transcript, tool and widget cards
  (their data is in the transcript, `details.widgets`), a codemode script's
  nested calls (on the outer tool result as `nestedCalls`: `{ id, name,
  arguments?, argumentsBytes?, status: ok|error|unfinished, durationMs?,
  error? }` and `complete`; never their results), its subagents (top-level
  `subagents`, one per child, last write per child from the parent's
  `kemiri-assistant-subagents` records: `{ id, title, task, model, thinking, status,
  startedAt, endedAt?, workingMs, turns, currentTool?, activity, result?,
  error? }`; the panel draws the same list), note links (opened
  from the offline notes). A line says since when it is offline.
- Online, a chat streams over SSE as now, and the store takes what the
  stream brings at `message_end` and `agent_settled`, so what the user saw
  is what is kept.
- A guard question shows, but Allow and Don't allow wait for the network,
  saying why.
- Renaming, tags, deleting, and the model and effort (from the kept catalog)
  are changes like any other: queued, and asked about on conflict.

### Queued messages

- A message written offline waits in the outbox, shown in the chat as not
  sent yet, and goes when the server can be reached, in order, the images
  with it. The server drops a client id it already has, so a send that
  timed out is never posted twice.
- The model is told when it was written as well as when it arrived: a
  hidden note like the location note (`location-note.ts`). The location fix
  is the one from when it was written, with its age.
- It goes as a follow-up when a run is going, as today.
- A run a queued message starts may ask a guard question; it waits for the
  user as any does, and the push brings it when the phone is back.
- If its chat was deleted meanwhile, it comes back to the user as not sent,
  its text kept.
- On a train: send first, fetch after, so a short window is enough to get
  the message out; replies come with the push and the next sync.

### Reminders

- The device keeps every pending reminder and at most the newest 500 of
  the history (text only, small); a sync sends only the rows changed and
  the ids deleted since its version, or the whole of it when it has none,
  names a version the store never gave, or is farther behind than the 500
  it would keep.
- Offline: a new one (typed text and time), accept, edit or dismiss a
  suggestion, snooze, done, cancel, set again, clear from the history. A
  draft by the assistant (the line to tell the assistant, the bell on a notification)
  needs the model: offline the editor starts as it does when the model
  can't draft (the notification's text, this evening) and says why.
- The device checks what the server checks (at most 300 characters, a year
  ahead, 60 days for suggestions), so a change is not refused later; the
  server checks again.
- **Going off from the phone**: an exact alarm per upcoming reminder
  (`USE_EXACT_ALARM`, meant for reminder apps; a ticket's inexact alarm
  half an hour ahead is fine, a reminder's is not), set again after a
  restart. Snooze and Done on its notification change the phone's copy at
  once (a snooze sets a new alarm) and queue.
- The server still pushes (for the web, and in case the alarm did not run).
  Both use the tag `reminder:<id>`; the phone remembers which reminder, at
  which time, it has shown or acted on, and drops a push for it, so one
  marked done offline does not come back with the push.

### The other screens

- **Tickets**: from the store; the PDF is kept on the phone with the ticket
  and opened from there. The departure alarm stays as it is.
- **Notes**: the list and each note as `/api/notes/[...path]` gives it
  (properties, body, backlinks), the whole vault. Read-only, as now.
- **Tasks**: the list; editing, pausing and deleting queue; Run now needs
  the server.
- **Phone notifications**: the server's 30 days; the bell's reminder works
  offline (the draft falls back, above).
- **Check-ins**: the overview and settings; setting changes queue; Check in
  now needs the server.
- **Settings**: readable; changes queue.
- **Voice**: recorded offline and kept; transcribed (`/api/transcribe`, on
  the server) when back, into the message it was recorded for, which then
  waits for the user to read it over and send it.

### Android

- One SQLite database in the app's storage, a table per dataset, plus a
  full-text index over chats, reminders, notes and notifications that
  ignores diacritics, as the server's search does. Check which full-text
  search the phone's SQLite has (FTS5, else FTS4 with `unicode61`, else a
  bundled SQLite). Plain `SQLiteOpenHelper` with append-only migrations
  counted in `PRAGMA user_version`, as `openAppDatabase` does on the
  server, rather than Room: no annotation processor, the same habits.
- Media files are kept by media id and dropped with the last chat or ticket
  naming them.
- Screens read the store; the network only fills it, so online and offline
  look the same. The top bar and the drawer say when the app is offline and
  when it last synced.
- Syncing: at start and when the app comes to the foreground, when the
  network comes back, on a nudge, and in a periodic WorkManager job (15
  minutes, network required). ColorOS stops background work (the
  listener's troubles in `android/README.md`); measure how late the
  job runs there, and lean on the nudges.
- `TicketKeeper`'s file and `Outbox` fold in: tickets are a dataset, and the
  outbox becomes the one for every write (notification events, messages,
  reminder, task, tag and setting changes), with the retry it has (15 s up to
  15 min, at once when the network comes back).
- Another server (Settings → server) means another store, as the view model
  starts over today.

### Web, on the laptop

- Page loads: the network first, then the cached page shell rather than
  `offline.html`. The cached shell must keep its Content-Security-Policy
  header (`#lib/csp`), which keeps a reply steered by untrusted content from
  loading anything: test it.
- All build output is cached when the worker installs (about 17 MB). Today
  it is cached as fetched, since a phone may never need the highlighting and
  diagram chunks; offline, a chunk never fetched is missing, and the laptop
  can afford it. `navigator.storage.persist()` keeps the browser from
  evicting the store.
- The same datasets and outbox, in IndexedDB, through the same `/api` routes
  as Android (not remote functions, whose wire format is SvelteKit's). Pages
  read the store; remote functions stay for what needs the server (drafts,
  Run now, Check in now). The layout takes the model catalog from the store.
- Search: a scan of the month's text in memory first (a few MB); SQLite in
  WebAssembly (OPFS) if that is slow.
- The open page sends the outbox, and so does the service worker's
  Background Sync (Brave is Chromium), with the tab closed. Brave sends
  Web Push only with "Use Google services for push messaging" on
  (`brave://settings/privacy`).
- Reminders: a service worker can't wake up at a given time without a push,
  so offline a reminder goes off on the laptop only while an assistant tab is
  open; otherwise the server's push comes when the laptop is back online.
- Background syncing happens while a tab is open. Periodic Background Sync
  exists only for installed Chromium apps and runs rarely.
