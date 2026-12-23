# Check-ins: the plan

the assistant asks a few
times a day what the user did and whether anything is worth remembering, so
that things get logged even when the user didn't think of opening the app.
How it works is in "Check-ins" in `web/README.md`; this file keeps
the decisions and what waits on missing pieces. It is off until the user
turns it on (Settings → Check-ins).

## What was decided

- **When.** Fixed times combined with adaptive timing (below), a few a day,
  plus an evening summary. Quiet hours ("nights") are configurable. Weekends
  are the same as weekdays. No quiet mode for meetings or driving yet (see
  "Later").
- **What it asks.** Starts from what the assistant already knows about the day,
  then leaves an open question for what it doesn't know. It never asks about
  specific topics ("did you work out?").
- **What it may use:** notification *metadata* only (app, count, time; never
  the title, text or sender), today's chats with the assistant, what today's
  journal already says (so it doesn't ask again), scheduled tasks, and the
  weather. Notification text is written by others: building a check-in from
  it would make the chat untrusted, and then every write to the journal
  would ask for confirmation. If the user asks about a specific message
  during a check-in, the agent reads it with `phone_notifications` as usual,
  and only that chat becomes untrusted.
- **Answering.** A direct reply from the Android notification, or a normal
  chat for longer answers. Voice means dictating the reply, nothing more.
- **Follow-ups.** the assistant can ask follow-up questions. The check-in ends only
  when the user says so in a message ("gata", "that's all"). Bullets are
  written to the journal as the conversation goes, so nothing is lost if
  the user never says they're done.
- **Saving.** Answering a check-in counts as asking to save: the
  `personal-notes` skill needs that exception written down. Bullets go to
  `Journal/YYYY-MM-DD.md` and, for structured data (fuel, a purchase), the
  related `Facts/` page, as the skill already does.
- **Two stores.** A `checkins` app (SQLite, `agent/apps/checkins/`) records
  the process: when each check-in was sent, the question, its status
  (pending, answered, ignored, finished), its chat, and what it wrote. The
  vault only gets the content. The table is what drives carry-over, the
  evening summary and adaptive timing.
- **Ignored check-ins** carry over: the next one covers the time since the
  last *answered* one ("Since this morning: …"), with no extra ping. The
  evening summary lists what was skipped.
- **Evening summary** at a configurable time. Skipped if the last check-in
  was answered and nothing has happened since; sent earlier if every
  check-in that day was ignored.
- **Web and Android.** Both get the push. Answering on one dismisses it on
  the other.
- **Language** of the questions is a setting.
- **Chat tags.** Chats get tags (check-in chats are tagged `check-in`); the
  chat list can filter by tag, on the web and Android. Tags are general:
  scheduled tasks and triage can use them later.
- **Settings revamp.** All check-in settings live on the server and are
  edited from the web and Android. The settings page gets redone around
  sections (General, Check-ins, Phone, Notifications, …): tabs or a side
  list on wide screens, a list that opens each section on phones.
- **No auth first.** The reply endpoint writes to the vault; it is built now
  and covered later by `AUTH.md` (deny by default catches it).

## Watch: context size

Raised by the user on 2026-09-28: do the chats and today's journal bloat
the check-in's context? Left as is for now, to see how it goes.

Measured on the scratch box: the check-in's first message was ~2,000
characters (~500–600 tokens) of a ~6,300-token first turn; the rest is the
base prompt every chat has (`AGENTS.md`, skills, tools). Worst case, late
in a busy day: 20 chat titles (~600 tokens), 16 hourly notification lines
(~400), the journal up to 6,000 characters (~1.5–2K) and the instructions
(~500), so ~3.5K on top of the base. Each check-in is a new chat, so
nothing piles up across the day. The bigger cost is saving: the turn that
saved grew to ~58K tokens from the `personal-notes` workflow (reading the
skill, `rg` over the vault, Facts pages, `jj` output).

If it becomes a problem:

- **Clip the journal harder** for the check-ins of the day (~2,000
  characters, the most recent part): it is there only so the assistant does not
  ask again about what is saved. Keep it whole for the evening summary,
  which summarizes it.
- **Keep the chat titles**: cheap, and the most useful signal. Fewer (10)
  if there are many.
- **Fold notification hours** into fewer lines (morning, noon, afternoon)
  or only the top apps of the whole time covered.
- **Make saving cheaper**: a compact version of the `personal-notes`
  instructions in the check-in prompt so the model need not read the whole
  skill, or a small tool that appends a journal bullet and commits, instead
  of `rg`, `read`, `edit` and `jj` through bash.
- **Measure first**: log the check-in prompt's length and each turn's
  input tokens (the session files have both) over a week of real use.

## Adaptive timing, with what exists today

Each fixed time is a window (e.g. 13:00 means 12:15–13:45). Within the
window, the assistant sends at the first good moment; if none comes, at the end of
the window. Good moments it can see now:

- **The phone is in the user's hand:** a notification was clicked or
  dismissed by the user (`removal` in the notifications store) after a quiet
  stretch.
- **A burst ended:** many notifications from one app, then silence for a
  while (metadata only).
- **Not while chatting:** no check-in while the user is talking to the assistant;
  if they chatted recently, the check-in waits or covers that chat instead.
- **Learning from answers:** the table records when check-ins were sent and
  answered. If the 13:00 one keeps being ignored but the user answers late,
  move the window toward when they actually answer.

## What was built, and where it differs

All of the above, on the web and Android, with these choices made on the way:

- **No tools before the answer.** The first real run called
  `phone_notifications` to "see the day", which made the chat untrusted, so
  every save would have asked. A check-in's chat now blocks every tool call
  until the user has answered (`NOT_YET` in `checkins/tools.ts`); the prompt
  says to read notifications only when the user asks about one.
- **Replies go to the chat's usual endpoint** (`POST
  /api/sessions/:id/messages`), not one of the app's: the Reply action is on
  every finished reply, not only check-ins.
- **Dismissing on the other device** works on phones (a `clear` FCM
  message). Browsers can't take a notification away without showing one,
  so on the web the next reply replaces it.
- **Tags** are in `agent/chats/tags.db`, next to the chats, not in an app.
  Scheduled runs are tagged `task` too.
- **Weather is not in the context yet.** The prompt blocks tools for the
  first message, so getting it would mean the server running `vremea`
  before the chat starts.
- The model sometimes names things that are not in the context (a church it
  made up); the prompt says to name only what is listed. Worth watching in
  real use.

Tested: 85 new server tests on the plan, moments, store, prompt, app and API,
the tools and pushes; Android unit tests for the settings, prompts, tags and
push messages; a real check-in with the local model on a sandboxed scratch
box (question, answer saved to the journal and Facts, follow-ups, "gata");
the screens on the web and the emulator. Not tested on a device: Reply from
a notification (the scratch box has no Firebase).

## Later: ideas waiting on missing pieces

Come back to these as the pieces in `ROADMAP.md` land.

| Idea | Needs |
|---|---|
| Ask when the user leaves a place or gets home | Background location, geofencing (ROADMAP.md 3, 4) |
| Ask when a calendar event ends; stay quiet during meetings | Calendar (ROADMAP.md 4) |
| Stay quiet while driving | Activity recognition or the car's Bluetooth (ROADMAP.md 4) |
| Evening summary when the user gets home, or plugs the phone in after 20:00 | Location; charging state sent from Android |
| "You were at Lidl at 18:10: anything to log?" | Location history (ROADMAP.md 4) |
| "3 messages from a contact around 14:00" instead of just the app: names from the user's contacts are the user's own data | Contacts (ROADMAP.md 4) |
| "You called X for 20 minutes" | Call log (ROADMAP.md 4) |
| "Looks like you worked out at 7: log it?" | Health Connect, activity recognition (ROADMAP.md 4) |
| Which apps the user spent the afternoon in | Usage stats (ROADMAP.md 4) |
| Workouts, meals and spending from answers go to their apps, not only Facts pages | The workouts, meals, budget apps (ROADMAP.md 5) |
| An answer like "I need to buy milk" becomes a list item or a place reminder | Lists store, place reminders (ROADMAP.md 1, 3) |
| A hands-free spoken check-in, the assistant talking back | Voice conversation (TTS, the assistant role) |
| The weather of the day in the question ("rainy afternoon: stayed in?") | The server running `vremea` for the prompt, as tools are blocked before the answer |
| Replying from a browser notification | Browsers' inline reply (Chrome dropped it); the web opens the chat |
| Taking a check-in's notification away in the browser once answered on the phone | A way to close a web notification without showing one |
| Asking whenever the moment is right, not only within the windows | More signals: screen on and off, charging, location |
