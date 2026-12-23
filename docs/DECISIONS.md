# Decisions

These choices guide changes to the project. Area plans
keep their own decisions (`OFFLINE.md`, `VOICE.md`, `CHECKINS.md`, `AUTH.md`).

- **NixOS runs the immutable server as a system service** (2026-12-23).
  Keep connector sources and artifact dependencies in the store. Store the
  signing key and editable box in private state. Share the Compose updater,
  not a second skill policy. Test systemd restrictions against real tool,
  browser and artifact launches. See `NIXOS.md`.

- **Compose keeps bubblewrap** (2026-12-22). Docker needs a syscall
  profile permitting namespace setup and unmasked system paths to mount
  private proc. Drop all capabilities, keep no-new-privileges and never
  fall back to host tools. Keep pairing credentials out of retained logs.
  On Ubuntu and Debian use a service-specific enforcing AppArmor profile
  for bubblewrap mounts, not a host-wide exception. Keep local skills and
  back up edits on a release conflict. The image uses the same signing-key
  helper and database migrations as a native install. See `COMPOSE.md`.

- **One disposable browser per chat** (2026-12-22). Treat even raw CDP as
  agent-controlled. URL filtering cannot protect uploads, downloads and
  internal pages. A localhost port is shared across chats, a profile alone
  does not hide files, and a process inside one tool dies with the call.
  Instead the server owns an independent zero-data bubblewrap launch with
  fixed arguments and a private pipe, mounted via a Unix socket per call.
  Reuse the artifact renderer's runtime closure, not its Playwright session.
  Serialize commands per browser, not globally: one client owns the raw
  pipe at a time. Children have separate sessions. A small local page cost
  roughly 260 MiB of proportional memory on one Linux host. Keep it through
  a normal pause but bound idle cost at the live chat timeout (30 minutes).
  On explicit host access keep the disposable profile and pipe, not the
  filesystem boundary. Never fall back to host access on launch failure.
  Preserve shared networking for local web apps; a port blacklist would not
  cover arbitrary listeners. See the network warning in `web/README.md`.

- **Skill accounts belong to the server** (2026-12-22). Run only reviewed
  operations after the existing command guard. A socket open to shell tools
  would let any command spend a grant. Environment injection or secret files
  inside the fence expose credentials to arbitrary commands. Keep declarations
  in server code rather than trusting skill metadata. A private sibling
  directory works on headless servers without an unlocked desktop keychain.
  Local encryption with a key beside the file would not protect against the
  host account. Protect backups separately. Keep manual payment and require
  separate approval for ordering, releasing seats and starting checkout.
- **Tool isolation is separate from the guard** (2026-12-22). Use fresh
  Linux bubblewrap launches with explicit filesystem grants and a new
  environment. A shell wrapper alone misses file tools and indirect reads.
  Path checks alone race links. Sandboxing the entire server together with
  tools would expose the server's own secrets. Keep shared networking for
  downloads and skills, accepting reachability of loopback and LAN services.
  Closing those reliably needs network isolation with controlled egress,
  not proxy environment variables or a hosts file. No implicit fallback:
  the per-machine opt-out requires confirmation and a persistent warning.
- **One SQLite file per app**, in `agent/apps/<id>/`, not one shared
  database; the core (`local.db`: auth, push, tasks) stays as is. Apps
  store data in SQLite, not markdown; the Obsidian notes stay markdown.
- **Command checks instead of asking about everything** (revisited
  2026-09-30: the user tapped Yes without reading). Read-only commands and
  skill scripts run; rules ask whatever the checker says; the checker sees
  only the user's messages and the call; everything the browser does goes
  through it until the report says otherwise; "Allow for this chat" never
  carries over to other chats or future runs of a task (the same command
  can be harmless in one and harmful in another). Revisit the rule list
  after the user has used it for a while.
- **The guard after the 2026-10-02 review** (decided 2026-10-03): "Allow
  for this chat" covers a skill script or app tool only with exactly the
  same arguments (programs still by name); no `enabledModels` allows no
  model; skill scripts listed read-only may write their own state and
  caches (`irc`, `carburanti`, `cfr webcam`); `checkin_finish` stays
  contained, as all it can do is end its own chat's check-in.
- **A script's calls are checked one by one, and taint sticks mid-script**
  (2026-10-07): the app registers pi's `codemode` tool itself with `models`
  off and inactive until a trial turns it on (`README`, Codemode). The
  `codemode` call is contained; each nested call is judged like a direct
  one, and once a script has read untrusted output the calls after it are
  judged in a tainted chat, so a read-then-act script asks. Nested results
  are not persisted, so the guard carries their untrusted sources, widget
  cards and written files onto the outer result. A script's time limit
  stops counting while a guard dialog waits for the user.
- **Asks are the exception** (asked 2026-10-08, after the first real
  chats: every question had been on a benign call). A command asks only
  when the checker finds real risk, when it cannot answer, or on the
  rules that veto it in a tainted chat: `deletes`, `system`, `assistant-files`
  and `serves-network`. `sends-data` and `runs-written-file` are flags the
  checker reads, so a low verdict lets the call run; for
  `runs-written-file` the checker is shown the code (inline, or the
  written file's content up to a size cap) and the call asks when it cannot
  see all of it. `assistant-files` covers changes to the assistant's files, never
  reads of them. An identical call in the same chat reuses its verdict
  (`guard.ts`).
- **Triage proposes, it never acts** (`ROADMAP.md` 1).
- GLiNER is a signal, never the security boundary; the boundary is the
  guard's confirmation.
- **Not pi-durable, for now** (2026-10-07). It survives crashes by design,
  but it is experimental (breaking changes in 1.0.3 and 1.0.4, days
  apart), loads no pi extensions, skills, `AGENTS.md` or `models.json`,
  cannot read the chats pi wrote, and its live clients keep no offline
  copy, so it would not replace the sync. Look again when its API has
  settled; the web app runs pi-coding-agent 1.0.4 now (the shared pi-ai),
  so only pi-durable's API stands in the way.
  Restart fixes, when they come, go in the current stack (`ROADMAP.md` 9).
- **Compaction is pi's until the assistant has a better one** (2026-10-07,
  `ROADMAP.md` 8).
- **The box's instructions split in two** (2026-10-21, for open-sourcing):
  `agent/AGENTS.md` says what the assistant does and is the same for everyone; the
  owner's facts (where they are, their workplace, their notes vault, what a
  place name means) live in a gitignored `agent/AGENTS.local.md`, which the web
  app appends after it (`boxFences`), with a tracked `AGENTS.local.example.md`
  as its shape. Skills are
  vendored into `agent/skills/` rather than symlinked into `~/.pi/agent`: a
  clone has to work without that directory, and a skill must not name a path
  under it. The vault comes from `KEMIRI_ASSISTANT_NOTES`, which the app hands to the
  agent's commands, and the `personal-notes` skill reads it.
