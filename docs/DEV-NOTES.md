# Development notes

How to work on the repo without breaking a running setup, and the gaps
known so far.

## Practical notes

- A running Kemiri Assistant dev server (`vite dev` in `web/`) has HMR and
  picks up edits while you work; it may need a restart after
  store/extension changes. Don't point test code at `agent/apps/`.
- **A scratch server with a real model must run sandboxed.** A plain
  scratch server can reload with the real `.env` (the real box, the real
  pushes), and the model writes to absolute paths it guesses: it wrote to
  the real vault under `$HOME` although `HOME` pointed elsewhere. Run the
  scratch server from a copy of the app with its own `.env`, inside
  bubblewrap: `/` read-only, `/tmp` writable, the scratch vault bound over
  the real vault, `node_modules` as a `--tmp-overlay`, and `vite dev
  --configLoader runner` with the copy's `cacheDir` in `/tmp`. Sync the copy
  with `rsync --exclude node_modules --exclude .env --exclude .svelte-kit`:
  copying `.svelte-kit` over a running copy made it reload without
  `KEMIRI_ASSISTANT_AGENT_DIR` and fall back to its own agent dir.
- A fresh scratch database initializes when opened. Use a new path and
  keep `DATABASE_URL`, `KEMIRI_ASSISTANT_AGENT_DIR` and the notes folder
  in the scratch tree. Never run schema push against a real box to test.
- Triage is on by default and follows the chat model, so a scratch box
  loads the same large chat model for it unless it is turned off or pointed
  at a smaller local model; that competes with anything else the machine is
  running.
- Bubblewrap 0.12 wants `--overlay-src <dir>` before `--tmp-overlay
  <dir>`; the other order is rejected.
- Target only disposable emulators. Never install on every connected device.

## Known gaps

- An app's `start()` loop (reminders firing, triage) keeps the code it was
  started with across Vite's hot reloads; when a store gains a migration
  while the dev server runs, that loop fails on the newer database
  ("newer than this code knows") until the server restarts.

- The guard does not cover: place names in the location note (from
  Nominatim), text the user pastes, look-alike characters in dialogs, and
  terminal pi (`scripts/kemiri-assistant`), which doesn't load it. Bash network
  detection is a heuristic.
- The guard's question as plain text (`message`, for apps too old to show
  `check`) is English, apart from the checker's explanation.
- No Android instrumented (Compose UI) tests for the new screens; only JVM
  unit tests.
- The web `client` vitest project (browser mode) doesn't run on NixOS:
  Playwright's own browsers fail (missing libglib). `csp.spec.ts` drives the
  system Chromium instead.
- Android 15+ hides one-time codes from notification listeners.
