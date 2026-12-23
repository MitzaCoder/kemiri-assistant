# Agent instructions — Kemiri Assistant repo

This file is for agents working **on** Kemiri Assistant: the web app, the skills and the
box. The assistant itself runs in the box and does not see it.

**Before anything else, read `docs/CONTINUE.md`** (where the last session
left off), and update it before you finish. Other docs are in `docs/`.

## Configuration

Keep local configuration and credentials outside tracked files.
Keep `web/.env.example` in sync with every new setting (`bun test cli`).

## Layout

- `agent/` — the Kemiri Assistant box, a pi agent dir of its own that replaces
  `~/.pi/agent` for the assistant: `AGENTS.md` (the assistant’s instructions, the same for
  everyone), gitignored `AGENTS.local.md` (the owner's own facts, which the app
  appends after it; `AGENTS.local.example.md` is the tracked shape),
  `settings.json` (default and allowed models) and `models.json` (the
  providers it serves) — both gitignored and made from the tracked
  `settings.example.json` and `models.example.json` — `skills/`,
  `extensions/`, and gitignored `sessions/`, `workspace/` (the agent's cwd),
  `voices/` (the reference clips text-to-speech clones; see `docs/VOICE.md`)
  and `auth.json` (absent: no cloud providers). The skills are vendored here,
  each in its own directory.
- `web/` — the web app. It runs pi on the box and fences it in:
  only the box's `AGENTS.md` and skills, only models allowed by its
  `enabledModels` (`src/lib/server/pi/fences.ts`). `bun run box` there prints
  what a session loads.
- `android/` — the native Android app (Kotlin, Compose). Its flake
  devShell, loaded by direnv, provides the SDK and JDK; see its README.
- `scripts/kemiri-assistant` — the `kemiri-assistant` command: `serve [--tailscale]`, `pair`,
  `service install|uninstall|status`, `update` and `doctor`, implemented in
  `cli/` (TypeScript, run with Bun; `bun test cli` at the root). With no
  subcommand, or with `pi`, it is still pi in a terminal, in the box.
- `docs/` — `CONTINUE.md` (the bridge between sessions), the roadmap,
  decisions, development notes and the plans per area.

## Skill CLIs

Write CLIs that ship with skills in Go, standard library only, as
`package main` in the skill directory. Invoke them through a
`scripts/<name>` wrapper that builds a static binary
(`CGO_ENABLED=0 go build`) into `bin/<OS>-<CPU>/` on first use and when the
sources change — see `agent/skills/vremea/scripts/vremea`. Never commit
binaries: they are platform-specific; `bin/` is gitignored per skill.

For the web app, a CLI can also print widget cards on stderr when
`KEMIRI_ASSISTANT_WIDGETS=1` is set (see "Widgets" in `web/README.md`). The model never sees
the card data, only a hint that the user sees a card, so do not repeat what
a card already shows. A card hands the user a file (an image, a PDF) by
naming it, `{ "file": "/abs/path", "name": "…" }`: the web app keeps it with
the chat. Never have a skill serve files or print them for the model to pass
on.

A CLI that passes on text others wrote (web pages, messages, notifications)
prints `@@kemiri-assistant-untrusted {"source":"…"}` on a line of its own when
`KEMIRI_ASSISTANT_UNTRUSTED=1` is set, and every new skill goes in `UNTRUSTED_SKILLS`
or `TRUSTED_SKILLS` (`web/src/lib/server/pi/untrusted.ts`); see
"Untrusted content" in `web/README.md`. It also gets a summary in
`SKILL_SUMMARIES`, and its scripts that only read go in `READ_ONLY_SCRIPTS`
(`web/src/lib/server/pi/command-rules.ts`), so they run without
asking in an untrusted chat; see "Command checks" there.

## Apps

Features that keep data of their own (phone notifications; later workouts,
meals, a budget) are apps: `web/src/lib/server/apps/<id>/`,
listed in `apps/index.ts`. Each has its own SQLite file in `agent/apps/<id>/`
with append-only migrations (`openAppDatabase`), its API under
`/api/apps/<id>`, its screens on the web and Android, agent tools whose
guard treatment it declares (read-only, contained, untrusted), and the
dataset devices keep to show it offline (`offline`, see `docs/OFFLINE.md`); see
"Apps" in `web/README.md`. Store data there rather than in markdown files;
the notes vault stays markdown, as Obsidian edits it. What a run over
untrusted text may do on its own is a contained tool: it only makes data the
user judges (a proposal), never an action; see "Notification triage".

## Auth

Every route is private unless it is listed in `PUBLIC`
(`web/src/hooks.server.ts`), and each entry there needs a reason
next to it. `web/src/hooks.server.spec.ts` calls every route and
every `*.remote.ts` without a session: keep it passing, and add to it when
the gate changes. Do not put credentials — the auth secret, the owner's
password — in the agent's environment or the box; auth does not fence the
agent, and the guard alone does not keep a secret out of its output.

## Tests

After changing the web app's server or the box, run
`bun run test:unit -- --run --project server` in `web/`; for the
Android app, `./gradlew testDebugUnitTest` in `android/`; for the
`kemiri-assistant` command, `bun test cli` at the root. The command's tests put a fake
`tailscale` and `systemctl` on the PATH and write units into temp dirs: they
must never touch the real Tailscale or install a service. The guard
against prompt injection is tested end to end there: keep those tests
passing and add to them when it changes.

When a dependency changes, rerun `node scripts/notices.mjs` at the root: it
regenerates `THIRD-PARTY-NOTICES` and the APK's notices asset from what is
installed and resolved, taking the license texts from `licenses/`, and
`--check` fails when either is stale.

A server run with a real model to try something end to end runs against a
scratch box, never `agent/` or `~/Notes`, and in a sandbox (bubblewrap:
the home read-only, a scratch vault over `~/Notes`): the model writes to
absolute paths it guesses. See “Practical notes” in `docs/DEV-NOTES.md`.
