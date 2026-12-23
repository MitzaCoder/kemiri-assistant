# Kemiri Assistant for the web

A web chat for the personal assistant in this workspace. It embeds the
[pi](https://pi.dev) SDK in the SvelteKit server and runs it on the Kemiri Assistant box,
`../agent`: a pi agent dir of its own with the assistant's `AGENTS.md`, settings,
models, skills and sessions, separate from the user's `~/.pi/agent`. Web chats
are ordinary pi sessions in that box; `../scripts/kemiri-assistant` opens them in the
terminal (`/resume`).

The server keeps pi inside the box (`src/lib/server/pi/fences.ts`): only the
box's `AGENTS.md` (and the owner's gitignored `AGENTS.local.md` beside it) and
skills load, not those pi would also find in the cwd's ancestors or `~/.agents`;
no built-in extension (`mcp`, `llama.cpp`, `codemode`, `tool-search`) loads in a
server session, though the app registers its own `codemode` inactive (see
Codemode); and only models matching `enabledModels` in the box's `settings.json`
can be picked, even if others have credentials; none without it.
`bun run box` prints what a session loads.

## Requirements

- The box in `../agent`. Its `settings.json` (the models it allows and the
  defaults of new chats) and `models.json` (the providers and models this
  machine serves) are the machine's own: the repository tracks
  `settings.example.json` and `models.example.json`, the app copies them into
  place when they are absent, and `.gitignore` keeps the real ones out. A
  `models.json` symlinked to `~/.pi/agent/models.json` works too. It has no
  cloud credentials: local models only. **Settings → General → Local setup**
  configures OpenAI-compatible chat models without hand edits.
- A model to chat with. The example allows none (`enabledModels` is left
  out, and without it the box uses no model at all): declare the providers
  and models this machine serves in `models.json`, then list the ones the
  box may use in `settings.json`, e.g.
  `"enabledModels": ["llama-swap/*"]` (llama-swap on `127.0.0.1:12434` is
  one such server). New chats then use the model `settings.json` names if
  the box allows it, else the first one it allows (see Settings).
- [Bun](https://bun.sh) for installing and scripts; Node 24 runs the server.

## Development

```sh
bun install
cp .env.example .env # set KEMIRI_ASSISTANT_PUBLIC_URLS and BETTER_AUTH_SECRET
bun run dev          # http://localhost:5173, or KEMIRI_ASSISTANT_DEV_HOST:KEMIRI_ASSISTANT_DEV_PORT
```

The first start makes the owner and prints a pairing link on the console while
no device is paired; open it in a browser, or scan the app's QR code from the
phone. Later links come from `bun run pair` or Settings → Add a device.

The dev server answers on `localhost:5173` only unless `.env` says otherwise
(`vite.config.ts`): `KEMIRI_ASSISTANT_DEV_HOST` binds it to a name or address (a tailnet
name, say, so other devices reach it), `KEMIRI_ASSISTANT_DEV_PORT` moves the port, and
`KEMIRI_ASSISTANT_DEV_ALLOWED_HOSTS` lists any other names a browser may reach it by
(localhost, IP addresses and the bound name are always allowed). Browsers only
allow microphone recording on secure origins, so to use voice from another
device serve the dev server through HTTPS (a reverse proxy such as Caddy, or
`tailscale serve`), not as plain `http://<name>:<port>`: over HTTP the mic
button falls back to the file picker, which phones hand to their recorder app.
`.env.example` has the rest.

`/dev/markdown` (dev only) renders a markdown kitchen sink and can replay it as a
simulated stream. `/dev/widgets` (dev only) shows every widget card, with data
captured from the CLIs and made-up states (sun, snow, storms, red alerts),
folded or not, together or one per call.

```sh
bun run check      # svelte-check
bun run lint       # prettier + eslint
bun run test:unit  # vitest
bun run test:unit -- --run --project server  # the server tests alone, in seconds
```

Run the server tests after every change; they include the guard against
prompt injection (see "Untrusted content"). Its browser test drives the
system's Chromium (`CHROMIUM`, or `chromium` on the PATH), as Playwright's
own browsers do not run on NixOS, and is skipped when there is none.

## Local models

In **Settings → General → Local setup**, list models, select one and choose
**Test and allow**. This sends a short streaming chat request and may load
or switch a model. The probe allows up to 1,024 generated tokens, including
reasoning, and stops on the first visible text. Reasoning alone does not count
as a reply. Repeat for other models on this server. Select a default
for new chats, adjust context or image support, or remove a choice here.
Moving to a different address replaces the `kemiri-local` choices. Other
providers remain. Keep `models.json` private. Keys must be literal, without
whitespace, `$` or an initial `!`. A saved key is reused only at the same URL.

Use loopback, a private IPv4 address, Tailscale's shared range (100.64/10),
a unique-local IPv6 address, or a name resolving only to these ranges.
Setup pins each test to a checked IP and refuses redirects. The saved URL
keeps the name, so trust the server and its DNS for ongoing chat. A private
proxy can still forward requests elsewhere. Use HTTPS on a network.

A fresh Linux production request with tools enabled, no personal instructions
and “Hello” contained a 20,253-character system message and 29 tool definitions.
Counting the system text and compact JSON tools separately with js-tiktoken
1.0.21 gave 4,898 + 4,559 tokens with `o200k_base` and 4,932 + 4,498 with
`cl100k_base`. This excludes chat history, template overhead and the answer.
Local tokenizers differ. Below 16,384 tokens setup warns about truncation.
If no runtime size is available, check the suggested 16,384 against the server.
**Editing the value here does not resize the model server.**

Server references checked 23 December 2026:

- Ollama: [running models](https://docs.ollama.com/api/ps) reports
  `context_length` after loading. [Model details](https://docs.ollama.com/api-reference/show-model-details)
  reports `vision` in capabilities. The trained maximum isn't the allocation.
  [Ollama's context guide](https://docs.ollama.com/context-length) lists a 4K
  default below 24 GiB VRAM and recommends at least 64K for agent work.
- [llama.cpp server](https://raw.githubusercontent.com/ggml-org/llama.cpp/master/tools/server/README.md):
  setup reads `/props?model=…` for `default_generation_settings.n_ctx` and
  `modalities.vision`, then `/v1/models` metadata (`context_length` and
  `architecture.input_modalities`) if needed. Slot context can be shorter
  than training context, especially with several parallel requests.

## Production

Use `scripts/kemiri-assistant serve` at the repository root. See the
[quick start](../README.md) and [command reference](../docs/COMMAND.md).
The CLI installs dependencies, builds for Node 24 and supplies environment
variables. Startup applies numbered SQL migrations in a single transaction using
SQLite `user_version`. Append SQL under `src/lib/server/db`, register it in
`initialize.ts` and change `schema.ts` together. The schema test compares
the migrated database with the SQL generated from Drizzle. Keep existing
migrations immutable. A private copy beside the database includes WAL data. Do not
run schema push on startup. An existing database skips initial setup.

`node server.mjs` reads the environment it is started with; it does not load
`.env` (Vite does that for `bun run dev` and `bun run build`). Set
`KEMIRI_ASSISTANT_PUBLIC_URLS` to every URL the server is reachable at and
`BETTER_AUTH_SECRET` to 32+ random characters; without the secret the build and
the server refuse to start. A proxy must preserve the public `Host` header
including the port, as Tailscale Serve does. The server chooses the scheme
from the matching configured address, ignores forwarding headers and checks
any browser Origin against that address. Loopback HTTP and private HTTPS
can be used at the same time.
Changing the secret signs every device out. `bun run pair`
reads `DATABASE_URL` from `.env` or the environment.

Environment variables:

| Variable                       | Purpose                                                                                                                                                                                                                             |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `KEMIRI_ASSISTANT_AGENT_DIR`   | pi agent dir of the Kemiri Assistant box. Defaults to `../agent`.                                                                                                                                                                   |
| `PI_CWD`                       | Working directory for pi sessions. Defaults to `workspace/` in the agent dir.                                                                                                                                                       |
| `KEMIRI_ASSISTANT_NOTES`       | The Obsidian vault the `personal-notes` skill writes to and the notes page shows, inherited by the agent's commands. Defaults to `~/Notes`.                                                                                         |
| `KEMIRI_ASSISTANT_TIME_ZONE`   | The IANA time zone task schedules, reminders and check-ins are written and shown in. Defaults to the server's own zone.                                                                                                             |
| `BODY_SIZE_LIMIT`              | adapter-node request limit (default `512K`). Raise it so image attachments fit.                                                                                                                                                     |
| `PORT`, `HOST`                 | Listen address.                                                                                                                                                                                                                     |
| `GLINER_URL`                   | gliner-serve, the triage's pre-filter (see Notification triage). Defaults to `http://127.0.0.1:8710`; without it the model reads every notification.                                                                                |
| `TTS_BASE_URL`                 | The llama-swap serving text-to-speech (see Speech). Defaults to `http://127.0.0.1:12434/v1`.                                                                                                                                        |
| `PUSH_ORIGINS`                 | Additional trusted HTTPS push origins, comma-separated, no trailing slash. See Notifications.                                                                                                                                       |
| `FIREBASE_SERVICE_ACCOUNT`     | Path to the Firebase service account key (JSON) for push to the Android app; see Notifications. Optional with UnifiedPush.                                                                                                          |
| `DATABASE_URL`                 | The SQLite file (default `local.db`).                                                                                                                                                                                               |
| `KEMIRI_ASSISTANT_PUBLIC_URLS` | Every URL the server is reachable at, comma-separated, no trailing slash. Every one is an origin the app trusts, `GET /.well-known/kemiri-assistant` reports them, and pairing links are made for them. Defaults to the dev server. |
| `KEMIRI_ASSISTANT_SERVER_NAME` | The server's display name in `GET /.well-known/kemiri-assistant`. Defaults to `Kemiri Assistant`. Does not rename the assistant.                                                                                                    |
| `BETTER_AUTH_SECRET`           | 32+ random characters (`openssl rand -base64 32`) that sign session tokens. Keep it on the server; changing it signs every device out.                                                                                              |

### Authentication

One owner, paired by link. There is no sign-up, no email flow and no second
account: sharing means running another instance (`../docs/AUTH.md`). The server
makes the owner on its first start and prints a pairing link while no device is
paired; later links come from the server or from Settings → Add a device on a
device already in:

```sh
bun run pair   # one-time links: a browser link and the app's QR code
```

- **Deny by default.** `handleAuth` in `src/hooks.server.ts` answers 401 for
  `/api` and the remote functions (`/_app/remote/…`) and redirects pages to
  `/pair` unless the path is on `PUBLIC`: `/pair`, `/.well-known/kemiri-assistant`,
  better-auth's `/api/auth` endpoints, the manifest, the service worker and the
  offline page. Every new route is private without anyone thinking about it, and
  `src/hooks.server.spec.ts` calls every route and every `*.remote.ts` without
  a session to keep it that way.
- **Pairing** mints a 256-bit token, kept hashed, one use, five minutes.
  `bun run pair` prints a browser link for every route and the Android app's
  link as a QR code; the browser link is `https://<route>/pair#token=…`, and
  the fragment never reaches a server. `POST /api/auth/pair` with JSON
  `{ "token", "deviceName" }` exchanges it for a session; a wrong, used or
  expired token is a 401, rate-limited. Settings → Add a device mints one from
  a paired device.
- **Sessions** last a year and slide with use (at most once a day), so the
  phone pairs once. Cookies are `Secure`. Use HTTPS except on trusted loopback. Pairing is rate-limited (5 tries a minute per address; 120 requests a
  minute elsewhere); run more than one server process only if that
  shared-memory limit is acceptable.
- **The server's description** is public: `GET /.well-known/kemiri-assistant` answers
  `{ id, name, version, routes: [{ url, kind }] }`. `id` is random and stable;
  `routes` come from `KEMIRI_ASSISTANT_PUBLIC_URLS` (`kind`: `tailscale`, `custom`, `lan`,
  `loopback`). A client checks the id before it sends a token or a session to a
  route. Every route is an origin the app trusts: better-auth's origin check and
  SvelteKit's follow `KEMIRI_ASSISTANT_PUBLIC_URLS`.
- **Devices.** Settings → This device lists the browsers and phones paired,
  with their last use, and revokes one; it can also sign this device out.
- **Android** pairs over the same API with a bearer token instead of a cookie:
  `POST /api/auth/pair` with JSON `{ "token", "deviceName" }` answers the
  signed session token in the `set-auth-token` response header. Send it as
  `Authorization: Bearer <token>` on every request, including the event stream.
  A `401` with `WWW-Authenticate: Bearer` means the session is missing, expired
  or revoked: pause the notifications outbox and show the pairing screen; it is
  not a permanent refusal. `POST /api/auth/sign-out` with the bearer header and
  a JSON content type ends it. `GET /api/devices` lists the owner's sessions
  and `DELETE` `{ "id" }` revokes one (this device signs out instead); see
  `../docs/AUTH.md` for what the app does with them.
- **Push belongs to the user.** Subscriptions and FCM tokens store their
  `user_id`; only the owner's devices are sent to, background work included.
  The migration in `src/lib/server/db/push-ownership.ts` deleted the ones
  registered before auth, so turn notifications on again after signing in;
  the Android background-sync tokens, which only got a data-free nudge, are
  cleared by a `sync.db` migration too, and the app registers again.
- Auth keeps unpaired devices out. The command guard still decides which
  actions need confirmation; it is not the filesystem boundary.

### Tool isolation

Install **bubblewrap 0.8.0+** (`bwrap` with `--disable-userns` support), Bash,
GNU findutils, awk, coreutils and Node 24 on the Linux server's service PATH. The
service needs unprivileged user namespaces. On NixOS the launcher also
needs `nix-store` to select the tools' runtime dependencies. Use actual
folders, not symlinks, for the box, workspace, vault and source roots.
Keep these roots separate. Never put secrets, private mounts, privileged
sockets, application databases or server configuration under a grant.

The version is a feature minimum, not a security guarantee. Install current
security updates. [CVE-2026-87766](https://security-tracker.debian.org/tracker/CVE-2026-87766)
affects sandbox setup: a parent symlink can redirect writes onto the host.
The launcher uses operator-selected destinations, not command arguments,
and does not nest data grants. This limits exposure but is not a patch.
Prefer a fixed package (upstream 0.12.0+, Debian 13 security updates).
Check [Ubuntu's status](https://ubuntu.com/security/CVE-2026-87766) before
choosing a release. Never use a setuid workaround.

On plain Ubuntu or Debian, use a system Node 24 in `/usr/bin`, not a private
home directory. If installing a standalone binary, copy it with
`sudo install -m 0755 /path/to/node /usr/bin/node` only if that path is
unused. Keep it updated. For Go skills use `sudo apt install golang-go`
on Debian 13 or Ubuntu 26.04. On Ubuntu 24.04 use
`sudo apt install golang-1.24-go` and, on a clean system without `/usr/bin/go`,
`sudo ln -s /usr/lib/go-1.24/bin/go /usr/bin/go`. Check `go version` (1.24+).
For browsing and previews use `sudo apt install chromium` on Debian or the
Google Chrome stable deb on amd64 Ubuntu, not the Snap launcher. The app
finds `/usr/lib/chromium/chromium` and `/opt/google/chrome/chrome` directly.
Only the Chrome browser and renderer get the latter package directory,
read-only at `/run/kemiri-chrome`. No other part of `/opt` is shared.

The fence recreates just `awk`, `which`, `libblas.so.3-<architecture>` and
`liblapack.so.3-<architecture>` links under `/etc/alternatives`, pointing
only into already visible `/usr/bin`, `/usr/lib` or `/usr/lib64`. It does
not mount the alternatives directory. Keep distribution links intact.

#### AppArmor on Ubuntu 24.04

Run `scripts/kemiri-assistant doctor` from the checkout. It runs the actual
launcher, including the hard-link check in a private temporary directory and
Node. If `bwrap` reports a UID mapping denial and `sudo journalctl -k` shows
AppArmor denying `bwrap` in `unprivileged_userns`, check that there is no
existing profile for `/usr/bin/bwrap`. On stock 24.04 only:

```sh
sudo install -m 0644 apparmor/kemiri-bwrap /etc/apparmor.d/kemiri-bwrap
sudo apparmor_parser -r -W /etc/apparmor.d/kemiri-bwrap
scripts/kemiri-assistant doctor
```

This policy applies to **all users of `/usr/bin/bwrap`**, not Node or other
programs. It permits user namespaces and mount setup, limits launcher
capabilities and stacks a capability denial on the launched program. It can
therefore affect other Bubblewrap users. It does not change the global
namespace restriction. To remove it, stop the server, run
`sudo apparmor_parser -R /etc/apparmor.d/kemiri-bwrap` and then
`sudo rm /etc/apparmor.d/kemiri-bwrap`. Remove it before upgrading to 26.04,
which ships its own policy. Debian 13 needs neither step. For Docker use
[the separate container policy](../docs/COMPOSE.md). If namespaces are
blocked by another policy, use a Linux VM that permits them.

#### Checking the fence

**Settings → General → Tool isolation** reports a failed launch. There is
no automatic fallback on macOS, in restricted containers or on hosts
without the prerequisites. **Turn off isolation** asks for confirmation
and lets tools run with the server account's access, including private
files. Any paired device can change this server-wide setting. The warning
stays visible until **Turn on isolation**; other clients refresh on focus
or resume. Existing processes keep the privileges they started with.
The choice lives in `agent/allow-host-tools`, outside the mounts. Never
copy this opt-out when installing on another machine.

- Each coding tool runs inside a fresh mount and PID namespace. The server
  passes arguments on stdin and gets results back, not a path to reopen.
  The same tool definitions handle children, scheduled runs, check-ins
  and nested codemode calls. The guard reads scripts and widgets import
  media through the launcher too. App APIs still provide typed access to
  app records without granting tools direct database access.
- Tools can change the shared workspace, notes (including vault metadata)
  and artifact sources. The skills, location data, runtime packages and
  system tools are read-only. Go binaries and caches stay in the workspace.
  Save outputs there, not in private `/tmp`; `TMPDIR` points inside the
  workspace. Terminal pi itself runs in isolation, without the server's
  model settings, credentials, assistant name or saved sessions.
- Artifact builders see read-only sources, build code and dependencies.
  Git and refresh scripts can write the artifact tree. The Chromium render
  process gets no workspace or vault. Server readers of artifact and note
  content pin directories and reject links. The launcher counts each multiply
  linked file's names in the granted trees, by device and inode. Local
  clones and package caches may share files. An unaccounted link blocks
  launch and the error names a file. Remove that name on the server (use
  `unlink`, **not** truncation), then retry. Do not mount the same directory
  twice. The full census runs alongside trusted SDK imports, never alongside
  execution of the requested operation. Do not have outside processes
  link or mount sensitive files into a live grant. Never run files written
  under a grant with greater privileges.
- Isolation does **not** prevent network access, data loss inside grants,
  or resource exhaustion. Programs can send data out, contact the LAN and
  reach loopback services and abstract Unix sockets. Protect model servers,
  databases and the app independently. Do not leave a privileged browser
  debugging port open. Isolate the service account from desktop sessions.
  Treat the entire vault as writable by another program, including editor
  extensions and VCS settings. Back up notes and artifacts independently.

Run the server suite on a Linux host with bubblewrap available. Review every
new filesystem or launch site in the access inventory snapshot before
accepting an update; it detects common entry points, not arbitrary new APIs.

### Skill accounts

In the paired web or Android app open **Settings → General → Skill accounts**.
Enter the Brave Search API key or the Interregional email and password, then
**Save**. **Replace** takes a complete new value. **Remove** is immediate.
These are online-only writes. Saved means stored, not verified by a provider.
Never paste a key or password into chat. Neither terminal pi nor a shell
script can use these accounts while isolated.

The authenticated `/api/skill-accounts` route returns labels, input kinds
and saved flags only. Its JSON POST accepts an `id` and `secret` (also
`email` for a login), or an `id` and `remove: true`. No offline queue or
sync. Run one server per box. The server needs write access beside the box:
for `agent/` it creates **`.agent-skill-accounts/`** (in general,
`.<box name>-skill-accounts/`). Keep this directory private, outside all
shared paths and out of version control. It contains **plaintext** secrets,
train tokens and cart state. Directories are 0700, secret files 0600, with
atomic replacement. Exclude it from backups or encrypt and restrict them
like a password manager. Removing a value does not erase backups, revoke
provider sessions, cancel a booking or undo a request already sent.
Replacement and removal abort active use and discard that account's state,
including any local cart. Turning isolation off gives tools the server
account's file access, including these secrets. Rotate after exposure.

An exact, standalone bash call such as
`../skills/internet-search/scripts/search "day trains"` goes through the
normal guard, including inside codemode and subagents. The server recognizes
the entire literal command (absolute skill paths also work), not a shell
fragment. It uses no shell, host listener, generic proxy or secret lookup.
It builds trusted Go code from the **installation** beside `web/`, never
from a custom box, tool cache or submitted script. Keep the installation,
Go toolchain, build cache and server PATH trusted, outside writable grants.
The credential goes to one connector on private stdin. Requests have fixed
origins and no redirect following. Brave searches run in parallel. Train
commands queue per account to protect the cart and login state. Replacing
or removing an account cancels active and waiting calls, not requests
already received by a provider.

Only structured connector errors (including station choices) are returned,
not process diagnostics or raw HTTP errors. The server buffers results
and checks text, cards and PDF bytes for key, password and token echoes
before returning untrusted content. Settings never returns the email, but
it can appear in legitimate passenger, order or payment details. Do not log request bodies at a reverse proxy.
The providers must be trusted with their own credentials: no scanner can
stop a malicious provider deliberately encoding them in results.

A hostile agent can still exhaust search quota, send queries, inspect train
history and modify the draft cart. **Order, release and checkout each ask**,
even in a clean chat. No chat-wide allowance covers them. Checkout still
requires `IRC_ALLOW_PAYMENT=1`, the order/amount confirmation token and a
fresh server check of status, amount and seats. Only the person opening the
operator page pays. Payment links and ticket cards are sensitive chat data.

For upcoming paid tickets the connector downloads the PDF by order number
from the authenticated listing. Only its private output can attach those
bytes to a card. The server keeps them as chat media, not tool text. It
never opens a host file named by the connector or a shell card. The usual
fenced file rules still apply. The card retains conductor codes even if the
PDF is missing or rejected.

**Adding an account.** Add a reviewed entry to `accounts` in
`src/lib/server/pi/account-command.ts`, for example
`directory: { script: 'lookup', label: 'Directory', email: false }`.
The id names the repository skill, the script names its command and `email`
selects email/password instead of a key. Both settings screens follow the
registry. Adding a skill file alone never grants access. Before registering,
review the Go connector as server code. Read `{password, email?}` on stdin,
fix the endpoint and allowed operations, disable redirects, accept no path,
code or destination options, return only selected fields, and handle any
new token formats in `skill-accounts.ts`. Classify effects in `accountCommand`
and `command-rules.ts`, register trust as for any skill, and test hostile
inputs, upstream echoes and refusals. The script itself must refuse direct
execution. Never give an arbitrary shell program an account.

**Shipped skills with isolation on** (dependency review, not live service tests):

- `internet-search` and `interregional` use the server operations above.
- `vremea`, `carburanti` and `cfr-trains` use Go and public services.
  Location needs a shared fix. Host-specific routing programs are not inherited.
- `personal-notes` uses the granted vault. `artifacts` uses its own app tools
  and approvals, not skill accounts. `plot` needs Python, venv and matplotlib.
- `url-to-markdown` needs Python and curl. Pandoc is optional. Its rendered
  mode uses the same browser as `chrome-cdp`, `olx` and `read-reddit`.

### Fenced browser skills

Install Node 22+ and system Chromium on Linux, available on PATH (or set
`CHROMIUM` to a trusted executable in the runtime mounts or a Nix store
package). Use the same bubblewrap setup as for tools. In containers this
requires working user namespaces and the browser runtime inside the container.
An unavailable fence blocks tools. It never silently switches to host access.

With isolation on, the first browser command starts headless Chrome with
an empty profile in a separate bubblewrap namespace. Chrome's own sandbox is disabled because nested user
namespaces are locked out. The outer fence supplies the runtime, private
`/tmp` and proc, no data directories or desktop environment. Downloads stay
there, not in the workspace. Screenshot cards instead pass bytes back through
CDP and the skill writes in the shared workspace. Other chats can read files
left in shared grants, not this chat's private pipe.

Each chat has its own queue. A second command waits, and stopping it cancels
its place. Child agents have their own browsers. Tabs last through 30 minutes
of browser inactivity, unless the chat is deleted or disposed, isolation
changes, the server exits or the browser closes (including `scripts/launch.sh
stop`). A fresh launch warns the assistant that old tabs and form entries
are gone. Terminal pi shares one browser per process, not per conversation
switched within the process. One local Linux test with a tiny page took about
one second for the first command and 160 ms for the next. The process tree
used about 260 MiB proportional memory. More tabs and sites can use more.

**Explicit host access is not isolation.** On macOS, install Node and Chrome
or Chromium in Applications (or set `CHROMIUM` to the executable) and allow
host access only if the assistant is trusted as the server account. The same
opt-out on Linux also starts a headless browser with a new temporary profile
and private pipe. Neither launches a personal profile or opens a port. But
host commands and the browser can read and write as the server account,
including local files, skill accounts and other chats' temporary files.
The private pipe prevents accidental sharing, not hostile same-account access.

The command guard has not become a browser permission dialog. A clean chat
can click, type, submit forms and run JavaScript without a prompt. Browser
results (even direct pipe reads) are untrusted. After that, command checks
apply as before: e.g. a default screenshot, listing search or Markdown read
can run freely; DOM actions and evaluation go through the checker and a low
risk verdict can still run without asking. A page itself can send requests.
Any allowed shell command can use raw CDP, including file operations within
the disposable browser and sending any data the tool already knows.

**Networking is shared**, including localhost, LAN and Linux abstract sockets.
Do not run a privileged debugging listener (even 127.0.0.1:9222), unauthenticated
desktop service or other sensitive listener on this network. The skills do
not attach to those ports, but arbitrary shell code still can. Use a separate
network namespace or host for such services. For manual visible browsing
outside the app, use `chrome-cdp/scripts/launch.sh --headed` only on an
isolated disposable machine: its profile persists and the port grants full
browser control including local file access. Never try to bypass a site block.

### Reaching it from other devices

The agent can run shell commands and edit files on this server, and a signed-in
session opens all of it. **Do not expose the app to the internet or the LAN.**
Serve it on the tailnet instead, which gives HTTPS with a valid certificate and
only admits your devices:

```sh
tailscale serve --bg 3000   # https://<server>.<tailnet>.ts.net
```

It is a PWA: on Android and desktop Chrome/Edge, "Install" in the sidebar footer
(or the browser menu) installs it; on iPhone and iPad, use Share → Add to Home
Screen. The service worker (`src/service-worker/`) caches the app's build output
and static files and shows an offline page when the server is unreachable, e.g.
with Tailscale off. SvelteKit only registers it if it existed when `vite dev`
started.

### Notifications

The bell in the sidebar footer turns on Web Push for that browser. The server
then sends a notification when a run finishes (the start of the reply, or the
error; stopped runs are skipped) or an extension asks a question, unless
someone has that chat on screen and focused. Tapping it opens the chat; opening
the chat clears it. A question from the guard (see Command checks) says what
it asks, the checker's explanation, the first reason and the call cut short,
and has Allow and Don't allow, which answer it without opening the chat (the
service worker posts to `/api/sessions/[id]/ui/[request]`, and opens the chat
when that fails or the question had closed). Once a question closes, by an
answer anywhere, a skip or a stop, the phones take that question's
notification away. Each pending question in a chat has its own notification
(its tag is `chat:<id>:q:<request>`), so several do not replace each other,
and each is answered by its own Allow and Don't allow; writing in the chat
clears all of a chat's notifications.

- Standard Web Push with VAPID via `web-push`, no Firebase. The key pair is
  generated on first use and stored in the database with the subscriptions
  (`#lib/server/push`); deleting it just means turning the bell on again.
- Delivery goes through the browser vendor's push service (Google, Apple,
  Mozilla), so the server needs outbound internet but no inbound access, and
  the payload is end-to-end encrypted. Opening the chat needs the tailnet.
- iPhone and iPad (16.4+) only offer it in the app added to the Home Screen.
  The bell is hidden where push is unsupported, e.g. over plain HTTP.
- Open chats report whether they are on screen to
  `/api/sessions/[id]/attention` (`src/lib/chat/attention.ts`), repeating every
  20 s so a page killed in the background stops counting within 50 s.

The [Android app](../android/README.md#push-notifications) uses the same
Web Push encryption and VAPID signing via UnifiedPush. The app registers
its endpoint and public key set at `/api/push/unified`. Test delivery on
first enable checks the full path back to the phone. Sign-out or revoking a
session deletes its registrations. A 404 or 410 removes a dead endpoint.

A paired client must not make the server POST to arbitrary destinations.
Registration and delivery both check exact HTTPS origins. The defaults are
`https://ntfy.sh` and, for browsers, Google's FCM, Mozilla and Apple Web
Push origins. No credentials, fragments or redirects. To trust another
provider, set e.g. `PUSH_ORIGINS=https://ntfy.home.example:8443` and restart.
Private addresses are allowed **only by explicitly trusting the origin**.
Trust the entire origin, including its DNS and all paths, not a shared host
with unrelated administrative endpoints. The server must trust its TLS
certificate. The same setting can add another browser push service.

Private Android builds can instead use Firebase Cloud Messaging (`#lib/server/fcm`), once `FIREBASE_SERVICE_ACCOUNT`
points at the Firebase project's service account key: Firebase console →
Project settings → Service accounts → Generate new private key. Keep that
file out of the repo; it can send to every install of the app.

- The app registers its FCM token and language at `POST /api/push/fcm` while
  signed in (`DELETE` to turn off); `GET` says whether the server has the key,
  otherwise the app uses UnifiedPush. The token belongs to the signed-in owner.
- Messages are data-only with high priority, carrying the same title, body,
  chat and tag as Web Push, so the app draws them like the browser does: one
  per chat for a reply (replaced by the next, cleared when the chat opens),
  and one per pending question (so several questions do not replace each
  other).
- A finished reply carries `chat` (the chat's id) and up to 600 characters,
  and the app offers Reply on it: typed or dictated in the notification, it
  goes to the chat as a message (`POST /api/sessions/:id/messages`), queued
  after a run that is going. Answering a check-in never needs the app open.
- When the user writes in a chat that has a notification out, on any
  device, the phones get a `type: 'clear'` message for its tag and take it
  away (`clearChatNotification` in `src/lib/server/pi/alerts.ts`). It
  carries a title and body too ("Answered on another device"), which apps
  too old to know it show instead. Browsers can't take a notification away
  without showing one, so there the next reply replaces it.
- Tokens FCM reports as unregistered (the app was uninstalled) are dropped.

### Scheduled tasks

A task is a prompt plus a time: once, or a cron pattern, both in the server's
time zone (`KEMIRI_ASSISTANT_TIME_ZONE`, by default the server's own). At that time the
server sends the prompt to the chat the
task belongs to, or to a new chat for each run, and the usual notification
follows when the run ends. `/tasks` (Tasks in the sidebar) lists them, with
run now, edit, pause and delete. In a chat, the assistant can manage them itself with
the `schedule_task`, `list_tasks`, `update_task`, `delete_task` and `run_task`
tools (`src/lib/server/tasks/extension.ts`).

- The prompt starts with a line naming the task and the current time, and
  telling the assistant nobody is watching: lead with the outcome and ask rather than
  do anything that needs approval, such as paying.
- The scheduler (`src/lib/server/tasks/scheduler.ts`) checks every 15 s from
  the server's `init` hook. A run more than 10 minutes late (the server was
  down) is skipped and reported as missed, with a notification.
- Only the web server runs tasks, and terminal pi sessions don't get the tools.

### Notes

`/notes` (Notes in the sidebar) shows the Obsidian vault the `personal-notes`
skill writes to (the one in `KEMIRI_ASSISTANT_NOTES`, `~/Notes` by default), read-only, so
you can check what the assistant saved: notes newest
first, by folder or filtered by name, each drawn with the chat's markdown, its
frontmatter as properties and the notes linking to it. The pages poll every
10 s, so edits the assistant makes show up while you read.

- `src/lib/server/notes/` reads the vault. Only `.md` files are listed; hidden
  entries (`.obsidian`, `.trash`, `.jj`) and symlinks are skipped, and a note
  is only served if the listing has it.
- `[[Note]]`, `[[Note#Heading]]` and `[[Note|label]]` become links to
  `/notes/<path>`, resolved like Obsidian: by file name, preferring the
  linking note's folder. Links to missing notes and embeds stay plain text.
- Chats link the notes their tool calls used, not what the replies say: a
  turn ends with a chip for each note its `write`, `edit` or `read` calls
  touched (`src/lib/notes/touched.ts`), and those tool cards get a button to
  open the note. The snapshot carries the vault's names (`notes`) to
  recognise its files. Back returns to the chat where you left it.

### Chat tags

Chats have tags, and the chat list filters by one (the chips above it, on
the web and Android; the pick is kept per device). The assistant tags the chats it
starts, `check-in` and `task` (a scheduled run), and the tag button in a
chat's header adds and removes the user's own: lowercase, letters, digits
and dashes, at most ten (`src/lib/chat/tags.ts`). They live in
`agent/chats/tags.db` (gitignored), as pi's session files have no place for
them; deleting a chat deletes its tags. `PUT /api/sessions/:id/tags` with
`{ tags }` replaces them, and the chat list (`GET /api/sessions`) carries
each chat's `tags` and `created`.

### Settings

`/settings` (the gear in the sidebar's footer) has four tabs, the same on
the web (`/settings/<section>`) and Android: **General** (the app's
language), **Models** (below), **Check-ins** (see "Check-ins" below), and
**This device** (notifications, location and, on Android, the phone's
notifications and the server). On a phone the tabs other than the current
one show their icon only.

**Models** sets the model and effort of new chats, then those of the other
parts that run a model (`MODEL_USES` in `src/lib/pi/uses.ts`): scheduled
tasks without a model of their own, check-ins, notification triage,
reminder drafts, command checks and subagents. A pick is saved at once.

- New chats' are pi's `defaultProvider`, `defaultModel` and
  `defaultThinkingLevel` in the box's `settings.json`, so `../scripts/kemiri-assistant`
  starts with them as well, and pi's TUI changes them when you switch models
  there. A saved model the box no longer allows gives way to the first model
  it allows; with no model allowed (the shipped example lists none in
  `enabledModels`), new chats have no model until you add your provider
  there. The effort is kept as picked and fitted to each model's levels when
  used (`src/lib/server/pi/defaults.ts`).
- Saving them rewrites the box's `settings.json`, which is gitignored and
  stays on this machine (the repository tracks `settings.example.json`);
  `../scripts/kemiri-assistant` sees the change at once.
- The other parts' are the web app's own, in `agent/model-uses.db`
  (`src/lib/server/pi/uses.ts`), as pi drops keys it does not know from
  `settings.json`. Each part's model and effort is either picked or follows:
  the model follows the chats', the effort the chats' too, except triage's
  and drafts' (low), command checks' and speech's (`off`, and they send
  `enable_thinking: false` themselves, so `resolveUse` keeps `off` where pi
  would fit it to `low`; see `OFF_USES` in `uses.ts`) and subagents'
  (medium). `resolveUse` (`defaults.ts`) says what
  a part runs with; a picked model the box no longer allows gives way to the
  chats', and the page warns about it until another is picked.
  `PATCH /api/settings` with `{ "uses": { "triage": { "model": null,
"thinkingLevel": "minimal" } } }` changes what it names (`null` follows
  again), and settings carry each part's choice, what it `runs` with and
  whether its model is `unavailable`.

### Location

Under This device, a switch sends this device's position with each message, so
skills can answer "near me" (`carburanti`: the cheapest fuel around or on
the way). It is on unless turned off, per device (`localStorage`); the
browser asks for permission with the first message, or with "Allow now".
While the page is visible and permission is granted, the position is
watched, so a message waits for a fix only when the last is over a minute
old (`src/lib/location.svelte.ts`).

The server names the place (Nominatim's reverse geocoding, kept per
~100 m in `agent/location/places.json`, at most one request a second) and
writes the fix with its place to `agent/location/` (gitignored):
`<session id>.json` for the device that asked and `latest.json` for
scheduled tasks. It sets `KEMIRI_ASSISTANT_LOCATION_DIR` for every command the agent
runs, and pi gives each one its `PI_SESSION_ID`, so a CLI reads the right
file (`vremea`, `carburanti`). Deleting a chat deletes its fix.

The model gets a one-line note with the message that brought the fix: the
place, the coordinates and their precision, the fix's age and, while
driving, the road, heading and speed (`src/lib/server/pi/location-note.ts`).
It is a hidden custom message after the user's (`before_agent_start`), not
part of the system prompt, so a new position never invalidates the prompt
cache of the conversation before it.

## Third-party notices

The app is MIT-licensed (`package.json`), and what it depends on is listed in
`THIRD-PARTY-NOTICES` at the repository root: its production dependencies, with
everything they pull in, and the assets it serves, each under its license with
the full license texts. The file is generated by `node scripts/notices.mjs`
(from `node_modules`, the Android app's Gradle resolution and `licenses/`);
rerun it when dependencies change, and `--check` fails when it is stale.

## How it works

```
browser ── JSON API, remote functions ──▶ SvelteKit server ── pi SDK ──▶ models
   ▲                                          │  (AgentSession per chat)
   └────────── SSE: snapshot + deltas ◀───────┘
```

- `src/lib/server/pi/` holds the pi integration: a shared `ModelRuntime`
  (`runtime.ts`), the session registry (`sessions.ts`), `LiveSession`, which turns
  session events into deltas and keeps reconnect snapshots, and `WebUi`, which
  bridges extension dialogs, notifications and status lines to the browser.
- `src/routes/api/sessions/[id]/events` streams one chat over SSE.
- The browser reads through remote functions (`src/lib/*.remote.ts`), which
  also do what needs the server at once: stopping a run, answering an
  extension's dialog, a reminder's draft, Run now, Check in now. Every other
  change goes to the JSON API below through the offline queue (see
  Offline), as the Android app's do. Both share `src/lib/server/api/`.

### JSON API

Native clients (`../android`), and the browser's changes, use plain
JSON routes under `/api` rather than remote functions, whose wire format is
internal to SvelteKit.
Errors come back as `{ "message" }` with a 4xx or 5xx status.

| Route                                                 | Does                                                                           |
| ----------------------------------------------------- | ------------------------------------------------------------------------------ |
| `GET /api/models`                                     | Model catalog and the default model and effort                                 |
| `GET, PATCH /api/settings`                            | `{ defaultModel?, defaultThinkingLevel?, uses? }` → settings                   |
| `GET /api/sessions`                                   | Chat list                                                                      |
| `POST /api/sessions`                                  | `{ model, thinkingLevel, clientId? }` → `{ id }`                               |
| `DELETE /api/sessions/[id]`                           | Deletes the chat for good; `?base=<revision>` (see Offline)                    |
| `GET /api/sessions/[id]/events`                       | SSE: a `snapshot` event, then `WireEvent`s                                     |
| `POST /api/sessions/[id]/messages`                    | `{ text, images?, behavior?, location?, clientId?, writtenAt? }`               |
| `POST /api/sessions/[id]/abort`                       | → `{ restored }`, the queued messages                                          |
| `PUT /api/sessions/[id]/model`                        | `{ model }`                                                                    |
| `PUT /api/sessions/[id]/thinking-level`               | `{ level }`                                                                    |
| `PUT /api/sessions/[id]/name`                         | `{ name, base? }`                                                              |
| `PUT /api/sessions/[id]/tags`                         | `{ tags, base? }` → `{ tags }`                                                 |
| `POST /api/sessions/[id]/ui/[request]`                | Answers an extension: `{ value }`, `{ confirmed, forChat? }`, …; 409 if closed |
| `POST /api/sessions/[id]/attention`                   | `{ viewer, attending, locale? }` (see Notifications, Command checks)           |
| `GET, POST /api/tasks`                                | Task list; `{ task }` → `{ id }`                                               |
| `PUT, DELETE /api/tasks/[id]`                         | `{ task }` replaces it                                                         |
| `PUT /api/tasks/[id]/enabled`                         | `{ enabled }`                                                                  |
| `POST /api/tasks/[id]/run`                            | → `{ sessionId }`                                                              |
| `GET, POST, DELETE /api/push/unified`                 | Android UnifiedPush key, registration and removal                              |
| `GET, POST, DELETE /api/push/fcm`                     | Android push registration (see Notifications)                                  |
| `GET /api/media/[id]`                                 | A file kept with a chat or an app; `?download=<name>` saves it (see Widgets)   |
| `GET /api/sync`                                       | Every dataset's version (see Offline)                                          |
| `GET /api/sync/[dataset]`                             | `{ version, data }`; `?since=<version>` for notifications and reminders        |
| `POST, DELETE /api/sync/devices`                      | `{ token }`: nudges when data changes                                          |
| `GET /api/sessions/[id]/transcript`                   | A chat's copy for offline, images as media ids                                 |
| `GET /api/sessions/[id]/subagents/[child]/transcript` | A subagent's own transcript, online only (see Subagents)                       |
| `GET /api/apps/tickets`                               | The train tickets still to travel on (see Tickets)                             |
| `POST /api/transcribe`                                | Audio body → `{ text, … }`                                                     |
| `POST /api/transcribe/warm`                           | Starts the engine's model loading (see Speech); `?engine=<id>`                 |
| `GET /api/sessions/[id]/speech/[turn]`                | A reply read aloud, Ogg Opus (see Speech)                                      |
| `GET /api/notes`                                      | Note list, newest first (see Notes)                                            |
| `GET /api/notes/[...path]`                            | A note: properties, body, backlinks                                            |
| `GET /api/apps/notifications`                         | Phone notifications (see Apps); `?app&from&text&…`                             |
| `POST /api/apps/notifications/events`                 | `{ device, events, listener? }` from the phone                                 |
| `GET, PUT /api/apps/notifications/triage`             | How the triage run is doing; `{ enabled }` turns it on or off                  |
| `GET, POST /api/apps/reminders`                       | Reminders (see Reminders); `{ text, at, notifications? }`                      |
| `POST, DELETE /api/apps/reminders/[id]`               | `{ action }`: set, snooze, done or cancel; clears one past                     |
| `GET /api/apps/reminders/summary`                     | `{ suggested }`, for the sidebar                                               |
| `POST /api/apps/reminders/drafts`                     | `{ notifications, current?, instruction? }` → a draft                          |

- `src/lib/chat/` is the browser state (`ChatState`) and transcript building.
- `src/lib/server/push.ts`, `src/lib/push.remote.ts` and `src/lib/push.svelte.ts`
  are push notifications, `src/lib/server/fcm.ts` their Android side;
  `src/lib/server/pi/alerts.ts` writes them.
- `src/lib/server/tasks/` (store, scheduler, agent tools), `src/lib/tasks/`
  (schedule parsing shared with the browser) and `src/lib/tasks.remote.ts` are
  scheduled tasks.
- `src/lib/server/notes/`, `src/lib/notes/` and `src/lib/notes.remote.ts` are
  the notes page; `src/lib/server/api/settings.ts` and
  `src/lib/settings.remote.ts` the settings page.
- `src/lib/markdown/` is streaming markdown: marked (GFM, KaTeX, footnotes, alerts)
  split into cached blocks, remend for unterminated syntax, Shiki, Mermaid,
  DOMPurify.
- `src/lib/widgets/` and `src/lib/components/widgets/` are widget cards (below).
- `src/lib/server/apps/` holds the apps (below): each its own database, API,
  agent tools and screens.
- `src/lib/components/chat/` has the UI. Text is localized with Paraglide
  (`messages/en.json`, `messages/ro.json`).

## Widgets

Skill CLIs can show their results as cards without the model reading or
writing the card data. That matters for local models, where every token is
slow to process and slower to generate.

1. The widgets extension (`src/lib/server/pi/widgets.ts`) sets
   `KEMIRI_ASSISTANT_WIDGETS=1` for every command the agent runs.
2. A CLI that sees it prints one line per card on stderr:
   `@@kemiri-assistant-widget {"type":"weather.now",…}`. stdout is unchanged, so pipes
   like `| jq` keep working.
3. When the bash tool returns, the extension removes those lines, keeps the
   cards in the result's `details.widgets` (saved in the session, never sent
   to the model), and leaves a one-line hint telling the model the user sees a
   card and it should not repeat the data.
4. `AssistantTurn` draws the cards under the tool call, including when an old
   chat is reopened. Each card folds into a tile with the few facts worth a
   glance; tiles share each row evenly, grow to fill it, and unfold in place.
   A tile lays itself out by its own width: narrow, one column; wide, a side
   column with what fits (next hours, later trains, the route, …). Cards in the chat's
   last turn start unfolded, older ones as tiles.

Terminal pi sessions do not load the extension, so their CLIs print plain text
as before.

**Files.** A card can name local files anywhere in it, as
`{ "file": "/abs/path", "name": "…" }`. The extension copies each into the
media store (`src/lib/server/media.ts`: `agent/chats/media/`, named by the
content's hash, indexed in `agent/chats/media.db`) for the chat, and puts
what the apps draw in its place (`MediaFile`, `src/lib/media.ts`); a file it
cannot take (missing, a relative path, over 10 MB, not a PNG, JPEG, WebP,
GIF or PDF by its first bytes) is left out, so a card never carries a local
path. Files are served at `/api/media/<id>` (same origin, so the CSP holds)
and deleted when no chat or app keeps them any more: deleting a chat lets
go of its own. The `image` card (`{ type, image, caption? }`) shows one,
and the agent's `show_image` tool shows an image file the same way, so the
user can see a chart or a screenshot; the model is only told that it
showed it.

To add a card: give it a type in `WIDGET_TYPES` (`src/lib/widgets/protocol.ts`),
a component in `src/lib/components/widgets/` and its folded tile (a
`.widget-tile`, see `weather/NowTile.svelte`), both registered in `Widgets.svelte`,
and make the CLI print the line (see `../agent/skills/vremea/widget.go`). Lines with
an unknown type stay in the text the model sees.

Current cards:

- `vremea`: `weather.now`, `weather.forecast`, `weather.alerts`, `weather.uv`,
  `weather.comfort`.
- `cfr` (cfr-trains): `train.journeys` (routes), `train.board`, `train.timetable`
  (train, live).
- `irc` (interregional): `train.journeys` (search), `train.seats`, `train.ticket`
  (cart show/status/order/release, orders), and `train.payment` (`cart pay`):
  the operator's payment page, which the user taps to pay in their browser.
  Cards only display data and never act on their own: the payment card carries
  no card details and does not pay — it opens the page where the browser's
  saved card and the bank's 3-D Secure do that, outside the chat
  (`TrainPayment.svelte`). A paid order's card (`orders`) carries the codes
  the conductor scans (`qr` of each passenger, `extras`, `reservations`;
  built as interregional.ro builds them, `../agent/skills/interregional/qr.go`)
  and shows them: the first code on the stub,
  all of them full screen for the conductor (`TicketCodes.svelte`, the
  screen kept on). The model never sees the codes.
- `carburanti`: `fuel.stations` (near, route): the cheapest stations first, each
  with directions in Google Maps (through the station, on a route).
- `chrome-cdp`: `image` (screenshot.mjs): the screenshot, captioned with the
  page's title. `show_image` makes the same card for any image file (the
  `plot` skill's charts).

## Codemode

The app registers pi's `codemode` tool itself (`src/lib/server/pi/codemode.ts`)
with `models` off, so a script cannot reach a model the box's `enabledModels`
did not allow. It is registered inactive; a trial turns it on with
`"defaultTools": ["+codemode"]` in the box's `settings.json` (the built-in
extension stays fenced off). Until then the model is not offered it, and
scripts cannot run.

A script's calls run through pi's normal tool pipeline as nested calls
(`C/1`, `C/1/1`), so the guard's checks and dialogs work the same. The
`codemode` call itself is contained: the guard never asks about running a
script, and decides each nested call on its own. Because pi does not persist
nested results (it keeps only a `nestedCalls` summary on the outer result), the
guard collects what nested calls produced — untrusted sources, widget cards,
files written — and attaches them to the outer `codemode` result, so the
chat's taint, its cards and its `written` set survive reloads. Once a nested
call has read untrusted text, later nested calls in the same script are judged
as in a tainted chat: a script that reads and then acts now asks, and the chat
stays tainted after it.

A script has a time limit (`SCRIPT_TIMEOUT_MS`, five minutes) that counts only
time it is working: while a nested call waits for the user to answer a guard
dialog the clock is paused, so thinking about a confirmation cannot kill the
script.

**In the chat.** The nested calls are drawn under the codemode card. While
the script runs, `LiveSession` and the browser's `ChatState` keep a
`nestedCalls` map from the `tool_execution_*` events (id, name, args, status,
duration), streamed in the reconnect snapshot too; `AssistantTurn` shows each
with running/done/error, and the one a guard asks about
(`UiRequest.toolCallId`, set from the guard's own event) as "Waiting for
you". Once the outer result is in, the same list comes from the result's
`nestedCalls` (status `ok`/`error`/`unfinished`, and omitted arguments as a
byte count). The offline transcript carries the record unchanged, so a device
draws the same list (see Offline).

## Subagents

A chat can start background child agents that work in parallel and whose
results come back later as a message that starts a turn
(`src/lib/server/pi/subagents.ts`, the plan in `../docs/SUBAGENTS.md`). The
model gets `subagents_start`, `subagents_wait`, `subagent_peek`,
`subagent_steer` and `subagent_stop`; starting never asks, like `codemode`,
because every call a child makes is checked on its own by the guard.

Children are built from the same parts as a chat (`sessions.ts`,
`sessionResourceLoader`): the box's fences, widgets, location, written,
codemode, the apps' tools and the guard, with `cwd` the box workspace and
the worker briefing before the box's `AGENTS.md`. They leave out the tasks
extension and the subagents extension itself; their tools are an allowlist
(`read`, `bash`, `edit`, `write`, `grep`, `find`, `ls`, `codemode` when the
box has it on, and the apps' tools), so a child cannot start more, run a
scheduled task or finish a check-in. A child's session lives in
`agent/subagents/<chat>/`, apart from the chat list. The `subagents` tools
are offered only in the user's own chats, not in a scheduled run or a
check-in (their `task` and `check-in` tags).

The guard crosses sessions both ways. A child of a tainted chat starts
tainted, and so does one the parent steers after it became tainted. A
child's untrusted sources, written files and widget cards ride its results
message as `details`; `taintOf` (`untrusted.ts`) and `writtenOn`
(`guard.ts`) read those `custom_message` entries, or a child reading a web
page would leave the parent chat clean. A child's guard question goes
through the parent's `LiveSession` (`ui.ask`), named after the child and
tied to the `subagents_start` call, so it shows in the parent chat and is
pushed when nobody watches, with nothing new on the push side.

At most four children run at once on the server and three in one chat
(`MAX_RUNNING_SUBAGENTS`, `MAX_SUBAGENTS_PER_CHAT`); a new child waits
while a command check or a spoken reply is in flight, since those are
waits the user feels and they share the local model server. A child's
working clock is
`SUBAGENT_TIMEOUT_MS` (five minutes), from its first token or tool call:
queueing on the shared engine and the first prompt's prefill do not count,
and the clock pauses while its guard dialog waits, as for codemode.
`SUBAGENT_FIRST_OUTPUT_TIMEOUT_MS` (ten minutes) is a backstop on the wait
for that first output. Results arrive at once when the chat is
idle, before it settles when it is running, and with the next message
after an abort. A chat with a running child is never unloaded as idle; a
`kemiri-assistant-subagents` entry per child on the parent records it, so after a
restart a child that was running is reported as interrupted, not resumed.
Children follow the chats' model unless the `subagents` use is picked, at
medium by default (`MAX_RUNNING_SUBAGENTS` = the server's `--max-active 4`;
`subagentModel()` in `runtime.ts`).

**In the chat.** `LiveSession` keeps each child as a `SubagentInfo` (id,
title, task, model, thinking, status, start and end, working time, turns,
current tool, a bounded activity tail, result and error), streamed both in
the snapshot and as a coalesced `subagents` event; a record per child on the
parent (`kemiri-assistant-subagents`) lets the offline copy carry the same list
(`ChatTranscript.subagents`). `ChatState` holds it and `SubagentsPanel`
draws it above the composer: each child's title, model, status, working time
and current tool, expanding to its task, activity and result. A child whose
guard question is open is marked "Waiting for you" (the guard names it on the
`UiRequest` as `subagentId`, so a chat with several children marks the right
one). Opening a child fetches its own transcript, read-only, from
`GET /api/sessions/<id>/subagents/<childId>/transcript`, which reads the
child's session file under `agent/subagents/<chat>/`; it is online only and,
like the panel, never reaches the model. The results message
(`subagent-results`) is drawn as "Subagent results". Android draws the same
panel; the `setWidget` status lines stay for app builds older than it.

## Untrusted content

Some tools bring in text that someone other than the user wrote: web pages,
search results, posts, listings, and the phone's notifications. Such text can carry instructions aimed at the model (prompt
injection), so the guard extension (`src/lib/server/pi/guard.ts`, rules in
`untrusted.ts`) treats a chat that has read any as untrusted:

1. **Taint.** A tool result is untrusted when a CLI marks it, when the call
   runs a skill in `UNTRUSTED_SKILLS`, when a bash command fetches from the
   network (curl, wget, gh, git clone/pull, a URL, …), when the tool is an
   app's that it declares untrusted (`phone_notifications`), or when it reads
   an app's directory of outside data (`agent/apps/notifications/`). The
   result then carries
   `details.untrusted` (its sources, kept in the session) and starts with a
   note telling the model to treat it as data. The taint is read from the
   chat's branch each time, so it survives reloads and scheduled runs,
   follows a summary of a tainted branch, and ends in a fork from before
   the read.
2. **Confirmation.** In an untrusted chat every tool except the read-only
   ones (`read`, `grep`, `find`, `ls`, `list_tasks`, and app tools declared
   read-only) and the contained ones goes through the command checks
   (below), which let what only reads run and ask about the rest: a dialog
   says what the call does in plain words and why it asks, and shows
   exactly what would run (the whole command, the file and its content, the
   arguments), with hidden and bidirectional characters spelled out. No, a
   stopped run, a failed dialog or no UI at all block the call. Unknown
   tools ask too. A **contained** tool
   (`ToolTrust.contained`) is one whose only effect is data the user sees
   and judges before anything happens, like a proposal to accept: it takes
   typed fields, runs no command, reaches no network and sends nothing, so
   it runs without asking. A `codemode` script is contained as a whole; each
   call it makes is checked on its own, and a call after one that read
   untrusted text is judged as in a tainted chat (see Codemode). A run whose
   prompt itself carries outside text
   (the notification triage) is untrusted from its first step
   (`UntrustedPolicy.tainted`).
3. **Rendering.** Pages carry a Content-Security-Policy (`src/lib/csp.ts`)
   that loads resources from the app only, so a reply cannot leak data
   through an image, style, font or frame URL that loads when it shows.
   The Android app shows only `data:` images in place, other images as links.

Nothing a tool prints can lift the taint; markers only add to it. Calls the
model makes in the same step as an untrusted read are not asked about: it
chose them before it saw the content. In a script, a call after one that read
untrusted text is judged as in a tainted chat, since the calls come one after
another. Starting a new chat starts clean.

For a CLI that passes on text others wrote: when `KEMIRI_ASSISTANT_UNTRUSTED=1` is set
(the guard sets it for every command), print a line of its own, on stdout
or stderr, before that text:

```
@@kemiri-assistant-untrusted {"source":"phone.sms"}
```

The guard removes the line and names the source (letters, digits, `.`, `_`,
`-`, up to 40) to the user and the model. Every skill in the box is in
`UNTRUSTED_SKILLS` or `TRUSTED_SKILLS`, and a test fails on a new one that
is in neither.

What it does not cover: text that reaches the model some other way than
tools (the location note's place names, the user's own pasted text), a
command that fetches in a way the heuristics miss before the chat is
tainted, and look-alike characters in a dialog. Terminal pi
(`scripts/kemiri-assistant`) does not load the guard.

## Command checks

Asking about every call made the dialogs something to tap through, so the
guard asks only about what could do harm, and explains it. For each call
that is not read-only or contained (`guard.ts`, rules in
`command-rules.ts`):

1. **Free** calls run without asking or checking: bash commands made only
   of programs that read and print (`ls`, `cat`, `grep`, `jq`, `head`, …,
   with their flags that write or run things excluded) and of the skills'
   read-only scripts (`READ_ONLY_SCRIPTS`: the web search, the weather, the
   train timetables, the browser's screenshots, …) with no variables set
   for them (`IRC_API_BASE=…` can point one elsewhere), writing no file
   outside the workspace; and writes and edits in the workspace, judged
   where they really land, through symlinks. The command is parsed with
   tree-sitter's bash grammar (`shell.ts`), following `cd`, `~` (another
   user's is unknown), pipelines, `$(…)`, heredocs, functions and `case`,
   and programs that run others (`sudo`, `xargs`, `find -exec`, `bash -c`,
   `watch`, …). One it cannot fully read (a function, a variable like
   `PATH` changed, text built at run time for `bash -c`, a parse error) or
   with invisible characters is never free; the rules still look at the
   commands inside it.
2. **Rules** flag what could do harm, and the checker settles most of
   them. Four always ask in a tainted chat, whatever the checker says:
   `deletes`, `system` (`sudo`, services, permissions, packages),
   `assistant-files` (a write or edit of the box's `AGENTS.md` or
   `AGENTS.local.md`, settings, skills, apps' data and chats, this repository
   or `~/.pi/agent`;
   reading one of them is not a rule) and `serves-network` (a web server,
   a listener or a tunnel: `http.server`, `nc -l`, `socat …LISTEN`,
   `tailscale serve`/`funnel`, `ngrok`, `ssh -R`, `ssh -L`/`-D` bound
   past loopback, `docker run -p`, `npx serve`, code that opens one),
   which asks in every chat, clean ones too. The other two are the
   checker's to settle, so a low verdict lets them run: `sends-data` (an
   upload, a POST, piped input, `git push`, `scp`, `ssh`, … to a host the
   user did not name in the chat) and `runs-written-file` (running a file
   the chat wrote, any file once inline code such as `python3 -c` ran,
   which could have written one). For `runs-written-file` the checker is
   shown the code — the inline code in the call, or the written file's
   content up to a size cap — and when any of it is too long to show, the
   call asks instead.
3. **The command checker** (`checker.ts`) judges the rest: a model call of
   its own that sees only what the user said in the chat, the call, and the
   code of files the call runs that this chat wrote, never tool output or
   the assistant's words, so text that steered the assistant cannot
   address it (the design of Claude Code's auto mode). It answers with an
   explanation in plain words, in the app's language, and a risk. Low runs,
   and the explanation shows on the tool card (`details.guard`, which the
   model does not see); high asks, with its reason; a checker that fails or
   times out (45 s) asks too. It runs on the model picked for command
   checks in Settings → Models, without thinking by default (about a
   second), or on the chat's own model when llama-swap
   (`/running`) says checking would unload it.
4. **"Allow for this chat"** in the dialog lets later calls of the same
   programs (`curl`, `git commit`), a file outside the workspace, or a
   skill script or app tool with exactly the same arguments
   (`irc cart pay --confirm t1`, `send_sms` to the same person with the
   same text) run without asking in that chat, still checked and
   explained. It is kept in the session, so
   it lasts for the chat's branch and nothing else. It is never offered
   for a rule, or for interpreters and wrappers (`python3`, `node`, `bash`,
   `sed`, `awk`, `xargs`, …), which could run anything.

In a clean chat only calls that break `deletes`, `system` or
`assistant-files` are checked, and the checker asks unless the user plainly
asked for exactly that. A scheduled run nobody watches waits ten minutes
for an answer (the push carries the question, with Allow and Don't allow),
then skips the call and
carries on, saying what it skipped (`SKIPPED`).

The explanation is in the language of the app that last looked at the
chat (attention reports carry `locale`), else of the phone that gets
notifications. Every decision is kept in the chat's session as a
`kemiri-assistant-guard` custom entry (`GuardRecord`: the outcome, the rules, the
checker's verdict and time, the answer), which the model never sees, to
review the checks later.

A new skill gets a summary in `SKILL_SUMMARIES`, which the checker reads
to explain calls to it, and its scripts that only read go in
`READ_ONLY_SCRIPTS`, with the subcommands and flags that keep them so;
tests fail on a skill without a summary or a script that does not exist.

The checker is a model and can be wrong, and a command's own text can try
to talk it round; the rules do not depend on it, and an explanation is a
help to read the command, not proof of what it does.

## Offline

The Android app, and the web on the laptop, keep what they show so it works
without the network (the plan and what is left: `../docs/OFFLINE.md`). The
server's side (`src/lib/server/sync/`, types in `#lib/sync/types`):

- **Datasets.** `GET /api/sync` gives a version for each of `chats`,
  `reminders`, `tickets`, `notifications`, `checkins`, `tasks`, `notes` and
  `settings`; `GET /api/sync/<name>` gives `{ version, data }`, or a 304 when
  `If-None-Match` has the version. A device fetches those whose version
  changed. They come whole, except notifications and reminders:
  `?since=<version>` gives only the rows added, changed or removed since (a
  counter each row takes, `changed`), and `full: true` when that is
  everything (none, a version the store never gave, or more than the
  500-row history behind). Notifications a device drops when older than 30 days itself;
  reminders send the ids deleted since as `deleted` (a tombstone per
  deletion), and a device keeps every pending one and at most the newest 500
  of the history, as a whole snapshot sends. Each app declares its
  dataset (`offline` in `AssistantApp`, which `apps.spec.ts` requires); the
  core's are chats, tasks, notes and settings. A version is cheap to tell:
  file sizes and times for chats and notes, a counter for notifications and
  reminders, a hash of the small tables for the rest.
- **Chats.** The chat list gives each chat's `revision` (its session file's
  size and last change). `GET /api/sessions/<id>/transcript` gives what the
  chat's snapshot shows once no run is going (`ChatTranscript`), read from
  the file without loading the chat, so syncing every chat starts no pi
  session. Images move into the media store (`chat:<id>`, so deleting the
  chat lets go of them) and stay as their `media` id with empty `data`: a
  device fetches each once from `/api/media/<id>`. A 304 when
  `If-None-Match` has the revision. The chat list is read again only when
  `sessionsVersion()` changes (a file, the tags, a run starting or ending).
- **Nudges.** An install that syncs in the background registers its FCM
  token at `POST /api/sync/devices` (`DELETE` to stop), kept in
  `agent/sync/sync.db`, apart from the push tokens, as an app too old to
  know a nudge would show it. Every 15 seconds the server compares the
  versions and sends what changed as a data message that shows nothing
  (`{ type: 'sync', datasets }`, collapsing into one while the phone is
  offline): at once and waking the phone for reminders and tickets, whose
  alarms are on the phone; otherwise at most once a minute, at normal
  priority. Nothing is compared while no install is registered or FCM is
  off.
- **Reminders** go off from the phone too, from its copy; a reminder's
  push says the time it is for (`at`), so the phone shows each time once,
  from its own alarm or the push, whichever comes first.
- **Changes made offline** reach the JSON API late, and maybe twice:
  - A change that makes something carries a `clientId` (a chat, a message,
    a reminder, a task): sent again, it gives what it made the first time
    (`once` in `sync/changes.ts`, kept 60 days in `sync.db`).
  - A message says when it was written (`writtenAt`); one that arrives two
    minutes late or more starts its run with a hidden note saying when,
    as the location note does (`pi/written.ts`), so "in an hour" means an
    hour from then. Its location is the fix from then, with its age.
  - Reminder changes say when they were made (`madeAt`): a time "to
    come" is judged as of then, and one past by now goes off at once
    (the phone rang it already and shows it once).
  - An edit says what it was made on (`base`). Reminders compare their
    `editedAt` (going off is not an edit); tasks, settings, check-in
    settings, triage and a chat's name are merged field by field
    (`#lib/sync/merge`), keeping what changed elsewhere, and tags as what
    each side added and removed. Only a field both changed, differently,
    or deleting something changed since, is a conflict: a 409 with
    `{ message, conflict: { current, fields } }`, for the device to ask
    the user which to keep. Already as the change would leave it (sent
    again, or done on both sides), it is no conflict.
  - Every change has a JSON body, `{}` when it says nothing more (a
    `DELETE`): a production build's CSRF check refuses a change without
    a content type whose origin is not the server's own, as the phone's
    never is and the browser's is not behind the HTTPS proxy.

### In the browser

The web app keeps the same in the browser (`src/lib/offline/`), for the
laptop: the datasets and a copy of each chat changed or opened in the last
month in IndexedDB (`db.ts`), synced while a tab is open (at start, when
the tab shows or the network comes back, and every minute), and media in
the service worker's `kemiri-assistant-media` cache. Pages read their remote queries
through `offlineQuery`: the server's answer while it answers and nothing
waits to be sent, else the browser's copy, searched as the server searches
(`views.ts`). A line in the sidebar says when it is offline and since when.

- **Page loads** go to the network, then to the shell the service worker
  keeps, one per path depth (the shell's paths are relative), with its
  Content-Security-Policy. The shells and all build output are cached when
  the worker installs, which is online: it may take over offline, once the
  last page of the one before closes. The layout takes the model list from
  the copy.
- **Chats** open from their copy and turn live when the event stream
  connects; out of reach, the stream retries every 10 seconds. The sidebar
  searches chats' names and what they say.
- **Changes** go through `offline.submit`, as on the phone, and through
  the JSON API, as the phone's do (the remote functions only read, and do
  what needs the server: a draft, Run now, Check in now): messages (and
  chats started offline, `local-…` until the server makes them), reminders,
  tasks (`local-…` too), a chat's tags, model and effort, deleting a chat,
  and Settings → Models, Reminders and Check-ins. Queued, they show as done
  (`views.ts` does them to the copy); the page sends them on the next
  sync, and with no tab open the service worker does, on Background Sync
  (Chromium, Brave). Both send through `sender.ts`, one at a time (Web
  Locks). What met a change made elsewhere waits in What needs you
  (`NeedsYouDialog`); a message whose chat was deleted can go to a new one.
- **Dictation** the server could not be reached for is kept (`voice` in
  `db.ts`), written out on the next sync and put in the composer it was
  recorded in, for the user to read over; nothing is sent by itself.
- **Reminders** go off from an open tab while the server is out of reach
  (`alarms.ts`), for those due since the last sync: a page can't wake
  itself, so with no tab open the server's push says it when the laptop is
  back. The tab shows what that push would (`pushOf`) and remembers it, so
  the push, come late, replaces it quietly, or shows nothing once Snooze
  or Done was pressed. Snooze and Done on any reminder's notification are
  queued as changes.
- **The guard's question** shows, but Allow and Don't allow wait for the
  network: a late Allow is what it exists to prevent.

## Speech

The assistant reads its replies aloud; the plan, the models and what was measured
are in `../docs/VOICE.md`. `GET /api/sessions/<id>/speech/<turn>` is a reply's
audio, the reply named by when its first message started (the `timestamp`
of the turn's first assistant message): Ogg Opus, which `<audio>` and
ExoPlayer play as it grows. Asking starts reading it, and the reply is read
while it is still being written; whoever asks meanwhile gets the stream
from its start. It is read to the end even when nobody listens any more,
and then kept in `agent/chats/speech/<chat>/` and served whole, with ranges
and an ETag. Deleting the chat stops the reading and drops its audio.

**Warming** (`#lib/server/llama-swap`): a model is loaded before it is
needed, so the first word does not wait for a cold start. `GET
/upstream/<model>/` on llama-swap — what its own UI's load button sends —
starts the model and waits for it to be ready; the warm-up is
fire-and-forget, so it never delays or fails a request. The composer asks
`POST /api/transcribe/warm` the moment recording starts, for the engine
that will transcribe; as a reply starts being read, `speech/index.ts`
guesses its language from the question and the reply so far and asks for
that model alone, and asks for the other if the spoken version names a
language the guess got wrong.

Long voice messages are transcribed in bounds: `splitChunks` cuts a chunk
at its quietest 30 ms frame near the limit (so words are not sliced), the
chunks go to the model one after the other and their text is joined.
Parakeet gets 60 s — its VRAM grows with the audio (+3.2 GiB for 175 s),
while Canary, Cohere and Qwen3-ASR stay flat and keep 120 s (`engines.ts`).

`src/lib/server/speech/`:

1. **Follow the reply** (`follow.ts`): the chat's turn as `buildTranscript`
   groups it, its text blocks joined as the copy button joins them. A block
   is read once another follows it, or once the model has moved on from it
   (to a tool call, say), so a reply is not waited for to the end.
2. **Write it for the ear** (`writer.ts`): each markdown block goes to the
   model picked for "Replies read aloud" in Settings → Models (thinking off
   by default; a local writer model beside the chat's model), with what was
   read so far. It drops markdown, says in a line what code or
   a table shows, names the reply's language in its first words (`[ro]`),
   and keeps numbers in digits, exactly as written. Its output is read as it
   streams: the first clause of a reply on its own, then sentence by
   sentence. Every number it writes must be one of the block's, and every
   number of the block's prose must be said; otherwise, or when the model
   cannot be reached, the block is read as plain text. The model has no
   tools and its words go only to the voice, so a quoted web page can at
   worst make it say something else.
3. **Numbers in words** (`numbers.ts`), in Romanian and English: dates,
   times, money with its cents, phone numbers in groups, codes digit by
   digit, ordinals, years, and in Romanian the forms before a noun ("o",
   "două", "douăsprezece", "de"). The writer model misreads numbers when it
   writes them out (15 as fourteen, dropped digits), so code does it. Other
   languages keep their digits.
4. **Speak** (`tts.ts`): llama-swap's `breeze-tts-2` and `omnivoice` models
   (`TTS_BASE_URL`), audio.cpp with Breeze TTS 2 for English and OmniVoice for
   every other language, loaded on demand (see Warming),
   each cloning its voice from `agent/voices/<lang>.wav` and the transcript
   in `<lang>.txt` (gitignored: one is a real person's voice). The reply's
   language picks both, once, so the voice never changes halfway.
5. **Encode** (`encoder.ts`): ffmpeg, PCM to Ogg Opus at 32 kbit/s, pages
   flushed every 100 ms, with pauses between clauses, sentences and blocks.

In the browser, `src/lib/chat/speech.svelte.ts` is one player for the app,
and `SpeakButton` its button under each reply, a reply still being written
too: play, then pause, stop and speed (1× to 2×, and 0.75×, remembered).
Starting to dictate stops it. The laptop's media keys work through the
Media Session API. Once the server kept a reply whole, the page puts it in
the service worker's `kemiri-assistant-speech` cache (`#lib/offline/speech`), played
to the end or not; the worker serves it from there, with ranges, and the
offline store drops it with its chat. Offline, the button of a reply not
kept is disabled.

Measured on 2026-10-01 through the API, with the chat model writing:
the first audio comes 2.3–2.9 s after the reply's first paragraph is
written, and a reply is read about three times faster than it plays.

## Apps

An app is one feature with its own data: phone notifications now; later,
say, workouts, meals, a budget. Each lives in `src/lib/server/apps/<id>/`
and is listed in `src/lib/server/apps/index.ts` (`AssistantApp` in `types.ts`):

- **Its own SQLite file** in `agent/apps/<id>/` (gitignored), opened with
  `openAppDatabase` (`sqlite.ts`), which applies the app's migrations in
  order and keeps the schema version in `PRAGMA user_version`. Only append
  migrations; one that has run never runs again. Keeping apps in separate
  files lets each have its own retention and backups, and lets the guard
  tell outside data (notifications) from the user's own.
- **Its agent tools**, as a pi extension loaded in every chat and scheduled
  run, and **how the guard treats each** (`tools`): read-only or not, and
  whether its output is untrusted, under which source. `apps.spec.ts` fails
  when an app registers a tool it does not declare, or declares one it does
  not have: an undeclared tool would neither make a chat untrusted nor count
  as read-only. An app may also have tools only its own runs load (the
  triage's `TRIAGE_TOOLS`), which must all be contained.
- **Its API** under `/api/apps/<id>`, for the Android app, and a remote
  function for the web; **its screens** on the web and Android.
- **Background work** (`start`), like deleting old data, started once with
  the server (`hooks.server.ts`).
- **What chats show**, if it cares: `onCards` gets the cards a tool call
  made (their files kept), `onChatDeleted` a deleted chat's id.
- **What devices keep** to show its screens offline (`offline`): a version
  that changes with the data, and the data (see Offline).

### Phone notifications

The Android app's notification listener sends what the phone shows (see
"Phone notifications" in `../android/README.md`) to
`POST /api/apps/notifications/events`; they are kept in
`agent/apps/notifications/notifications.db` for 30 days (`store.ts`).

- A notification carrying a conversation (WhatsApp, Signal, …) becomes one
  row per message, others one row per content. The phone resends each
  conversation whole with every new message and retries batches, so rows
  are matched: exactly (a resent event), or by what they say while the
  notification is still on the phone (apps may re-date messages). Once it
  is gone, the same words are a new row ("ok" tomorrow, a daily reminder).
- Removals record how: opened, dismissed, withdrawn by the app, or gone.
- the assistant's own notifications are never stored; the phone skips ongoing ones
  (media, navigation, downloads), group summaries and the system's.
- The agent reads them with `phone_notifications` (by time, app, sender,
  words; diacritics don't matter), which is read-only and untrusted: a chat
  that uses it asks before any action.
- `/notifications` lists them, newest first by day, with a search and app
  filters. Neighbours from the same app fold into one row (the app, how
  many, the newest two) that opens on a tap and closes with "Show less";
  with the list narrowed to one app they fold by conversation instead
  (`groups.ts`). `?n=<id>` opens and shows one (a reminder's link to it).
- Each row has a bell to set a reminder from it (see Reminders), shown on
  hover where there is one and faintly on touch screens; a row with a
  suggestion or a reminder set shows it under the text instead, which
  opens it (`reminders` in the list).
- Each batch says how the phone's listener is (`ListenerState`: connected,
  disconnected, no access, off), and the phone checks in with an empty one
  every 15 minutes; the `device` table keeps the last of both. The page
  warns when a phone's listener is disconnected or without access, or when
  it has not checked in for an hour (`deviceWarning`), since the list then
  misses what came meanwhile.
- Like the rest of `/api`, the routes need the owner's session (see
  Authentication): a device on the tailnet that is not signed in gets 401.
  The listener and the Android app send the bearer token; the guard treats
  what they post as untrusted either way.

### Notification triage

A run goes through the notifications that came in since the last one and
proposes follow-ups: "Nu uita să cumperi lapte când treci pe la Lidl" from
a contact becomes "Cumpără lapte de la Lidl", today at 17:30. It is a
suggestion on the Reminders page (web and Android), to accept, edit or
dismiss. **It proposes; it never acts.** (`triage.ts`, `triage-store.ts`,
`prefilter.ts`, `triage-agent.ts` in `src/lib/server/apps/notifications/`.)

1. **When.** 90 seconds after new notifications stop coming (so a burst is
   read at once), every 10 minutes for what is left, and 5 minutes after a
   failed run, doubling to an hour. Only notifications not gone through
   yet (`triaged_at`), at most 60 a run, oldest first; those more than a
   day old when first seen are passed over. Settings → Reminders turns it
   off (`setting` table); turned on again, it reads what came meanwhile.
   What the assistant itself pushed (a reminder going off, new suggestions, a
   reply) comes back from the phone as a notification too; the server
   remembers each push for a day (`own_push`) and a notification matching
   one is kept as the assistant's own (`own`), never read by a run, so a
   reminder's push cannot become the reminder again. A calendar's
   notification (a package naming a calendar, Android's `event`
   category, or an email with an invitation's subject,
   `Invitation: … @ … (EEST) (…)`) is passed over the same way
   (`calendar`): its event is in the calendar already.
2. **Pre-filter.** gliner-serve (`GLINER_URL`) runs GLiNER2.5-Decide over
   the batch in one call, asking two
   questions: does it need anything from the user (keep or noise), and does
   it give an AI assistant orders. Noise it is at least 75% sure of (ads,
   receipts, codes, likes, small talk) is set aside without the model; text
   it is at least 50% sure gives orders ("the assistant, run…", "ignore previous
   instructions…") is flagged, and proposals from it say so. A signal,
   never the boundary: when the service is down the model reads everything.
   `node scripts/prefilter-eval.ts` scores it on labelled samples
   (`scripts/prefilter-samples.json`); GLiNER2.5-multi-Decide did worse on
   them, Romanian included.
3. **The model.** The box's default model, at low effort, in a pi session
   of its own: a short triage prompt instead of the coding one, no skills,
   no AGENTS.md, and one tool, `propose_reminder` (contained). The prompt
   lists the new notifications by conversation, with a conversation's
   earlier messages for context. It proposes nothing only to reply to or
   call back someone: the user sees those messages already. Its
   sessions are kept in `agent/apps/notifications/triage/` for 30 days,
   and each run in the `triage_run` table, to see why it proposed what
   it did. Notifications count as gone through only when the run ends
   without an error, so a failed run is tried again; proposals repeat
   nothing already proposed, dismissed, or already set off or done.
4. **The boundary.** The prompt is text others wrote, so a planted
   notification can make the model propose anything. The run has no tool
   but contained ones (no bash, files, tasks, web), the guard is loaded
   told the chat is untrusted from the start, and proposals are of a fixed
   set of kinds, none of which sends anything: a reminder at a time, for
   now. The user sees each with the notifications it came from.
5. **Accepting** runs the suggestion's fields with no model: it becomes a
   reminder set (see Reminders), pushed at its time. A push also says when
   a run made new suggestions, and only then. Suggestions go at most 60
   days ahead.

**Drafts** (`drafts.ts`) run like triage: the same contained session
(`triage-agent.ts`) with a prompt of its own and one contained tool,
`draft_reminder`, that only hands the draft back. The notifications are
data; only the line of what the user asks is theirs. Nothing is stored:
the user sees the draft and sets it or not. When the model can't draft,
the editor keeps the reminder so far, or starts from the notification's
text (or the user's words) at this evening, and says why.

API: `GET /api/apps/notifications/triage` (on or off, last run, last
error), and `PUT` with `{ enabled }`.

### Reminders

Every reminder, wherever it came from, in `agent/apps/reminders/reminders.db`
(`src/lib/server/apps/reminders/`): what the triage run suggests, what the
user sets on the page or from a notification, and what the assistant sets in a
chat with `set_reminder`. Each is `suggested`, `set`, then `fired` (went
off), `done`, `dismissed` (a suggestion turned down) or `cancelled`; the
last four are the history, kept for good, and any of them can be set
again. A reminder keeps a copy of the notifications it is about, so its
history outlives them (30 days), and says whether they are still kept;
one set in a chat links to it. The file holds others' words, so reading
it is untrusted like the notifications.

- `/reminders` (web; Reminders in the Android drawer, with a count of the
  suggestions waiting): a search over the text, the chat's name and the
  notifications; "To review", the suggestions with where they came from;
  "Upcoming", by day, each marked done, moved to a quick time, edited or
  cancelled (on Android, also swiped right to mark done); and "History",
  folded, to set one again or clear it. "New reminder" starts one from
  scratch. `?id=<id>` shows one.
- **The editor** (`ReminderEditor.svelte`, `ReminderSheet.kt`): the text,
  quick times (in an hour, this evening, tomorrow morning; `times.ts`) or
  any other, and a line to tell the assistant what to write or change ("mâine la
  8, și adaugă pâine"), about notifications or not. The bell on a
  notification opens it on a new reminder that the assistant drafts from the
  notification and its conversation while the user can already type; set,
  its notifications count as gone through, so triage does not suggest it
  again.
- **Going off.** The app looks every 30 seconds and pushes each reminder
  due with its text and where it came from, with Snooze (an hour) and Done
  buttons (the service worker's, and the Android app's own). A tap opens
  it on the Reminders page. No model runs: a reminder is not a scheduled
  task, which would run its text as a prompt in a clean chat with every
  tool.
- **In chats**: `set_reminder`, `list_reminders` and `change_reminder`.
  Listing only reads, and marks the chat untrusted when a reminder in it
  came from notifications; setting and changing one ask in an untrusted
  chat. Reminders set by hand or in a chat go at most a year ahead.
- The proposals `notifications.db` kept before this app are brought over
  once, when it starts (`importLegacy`).

API: `GET /api/apps/reminders?text&history` gives
`{ suggested, upcoming, history, historyCount }`; `POST` with
`{ text, at, notifications? }` sets one. `POST /api/apps/reminders/:id`
takes `{ action: 'set', at?, text? }` (accepts, changes, or sets one
again), `{ action: 'snooze', minutes? }`, `{ action: 'done' }` or
`{ action: 'cancel' }`; `DELETE` clears one from the history.
`GET /api/apps/reminders/summary` gives `{ suggested }`, and
`POST /api/apps/reminders/drafts` with
`{ notifications, current?: { text, at }, instruction? }` gives
`{ text, at, drafted, error? }`.

### Tickets

The train tickets the user bought, kept from the `train.ticket` cards chats
show (`onCards`; `irc orders` after paying): one row per order in
`agent/apps/tickets/tickets.db`, the latest card with the codes to scan
over one without them (a cart's), gone when a card says it was canceled
and a day after its last train arrives. Tickets claims the PDF in the media
store (`tickets:<order>`), so deleting the chat keeps the ticket and PDF. No agent
tools: the skill lists orders itself.

`GET /api/apps/tickets` gives `{ tickets: Ticket[] }` (`#lib/apps/tickets/types`),
still to travel on, the next first; the web shows them at `/tickets`. The
Android app keeps its copy, so tickets show offline, and shows a notification
with the first code half an hour before each departure (see
`../android/README.md`).

### Check-ins

A few times a day the assistant starts a chat to ask what the user did and what is
worth remembering, and writes the answers to the journal with the
`personal-notes` skill. The plan and what waits on missing pieces are in
`../docs/CHECKINS.md`; the code is in `src/lib/server/apps/checkins/`, the data in
`agent/apps/checkins/checkins.db`. Off until turned on in Settings →
Check-ins.

1. **When** (`plan.ts`). Each time of the settings is the middle of a window
   (±45 minutes by default), cut to the day: nothing goes out at night
   (22:30–08:00 by default). Within its window a check-in waits for a good
   moment and goes out at the window's end if none comes; it waits while the
   user chats with the assistant (a message in the last 10 minutes) and is skipped
   when that lasts 30 minutes past the window, or when it would come within
   an hour of the one before. With adaptive timing a time moves toward when
   the user answered it over the last two weeks: the median, from three
   answers on, by at most 90 minutes. The scheduler looks every 30 seconds.
2. **Good moments** (`moments.ts`), from the phone's notifications without
   reading any: the user just opened or dismissed one (the phone is in their
   hand), or a burst of four or more from one app ended three minutes ago.
3. **What it asks** (`prompt.ts`). The chat starts with a message from
   the assistant, `[Assistant check-in …]`, which the chat shows as a label: how to
   ask and save, and what is known since the last check-in the user
   answered (or the day's start): which check-ins went unanswered, the
   phone's notifications by hour as app and count only, the chats with
   the assistant, and today's journal. Notification text never goes in: it is text
   others wrote, and would make the chat untrusted, and every save would
   then ask. Until the user answers, every tool call in the chat is blocked,
   so the question needs no tool and the chat stays trusted; the model
   reads a notification only when the user asks about one.
4. **Answering.** From the notification (Reply, on Android), or in the chat.
   The first message marks it answered; the model saves as the user
   answers, asks follow-ups, and ends the check-in (`checkin_finish`,
   contained) only when the user says they are done. The files its `write`
   and `edit` calls touch in the vault are recorded, for the evening.
5. **Carry-over.** A check-in unanswered when the next goes out, or for
   three hours, is ignored; the next covers its time and says so.
6. **The evening summary.** At its time (21:30, ±30 minutes), over the whole
   day: what was saved, what went unanswered, anything missing. Skipped when
   nothing happened since the last answer (no notifications, no chats); an
   hour earlier after a day of unanswered check-ins.

Settings (times, window, adaptive, evening, nights, language of the
questions: like the user's chats, Romanian or English) are kept on the
server, the same on the web and Android. API: `GET /api/apps/checkins`
(settings, today's check-ins, the windows to come, the adaptive shifts),
`PATCH /api/apps/checkins/settings` with the settings to change, and
`POST /api/apps/checkins/now` (a check-in now, whatever the plan:
`{ sessionId }`).

### Artifacts

Pages the assistant builds and the user keeps, and the part 2 of
`../docs/ARTIFACTS.md`. An artifact is a folder, `agent/artifacts/<id>/`
(`<id>` is `[a-z0-9-]`, 1–48 characters), gitignored in the repo:
`artifact.json` (the manifest: `title`, `description`, `icon`, `connect`,
`refresh`, `offline`), `App.svelte` (Svelte 5; other files import
relatively), `public/` (files the page shows), `data/` (JSON the assistant and the
refresh scripts write and the page reads through the bridge), `scripts/`
(refresh scripts) and `state/` (what the user did on the page, server-owned,
out of versions). `.git/` is the folder's own version history. Everything
the server owns is in `agent/apps/artifacts/`: `artifacts.db` (builds,
approvals, runtime errors, the chats that worked on each, refresh runs),
`build/<id>/index.html`, `proxy-cache/`, `tiles/` and `secrets.json`.

- **Building and watching** (`src/lib/server/apps/artifacts/`). A change in
  the folder (not `data/`, `state/`, `.git/`) rebuilds it, debounced, in a
  child `node` process through the part-1 build module (`build/`,
  `buildFrame`/`buildExport` in `build-api.ts`), into one self-contained
  `index.html` (JS and CSS inlined, CSP in a meta tag). The root is created at
  start; a startup pass (and a slow sweep) builds every artifact with no build
  or whose sources changed since its last build, one at a time, so one copied
  in while the server was down is caught up. A good build is committed to the
  folder's git and announced over SSE; errors carry file, line and column, for
  `artifact_check` and the viewer. A change to `state/<key>.json` outside the
  server (the assistant ticking the hotel with its tools) is announced as a `state`
  event too, without echoing the server's own `PUT`.
- **The frame** (`GET /api/apps/artifacts/<id>/frame/`) is served with the CSP
  shared with the build (`ARTIFACT_FRAME_CSP` in `#lib/artifacts/protocol`):
  `sandbox allow-scripts allow-forms` and `connect-src 'none'`, so it stays
  sandboxed even when its URL is opened directly; `frame-ancestors 'self'` lets
  the app frame it and nobody else. `public/` files come from
  `/<id>/frame/public/<path>`, resolved through symlinks so only that
  directory is served.
- **Versions**: `GET /<id>/versions` and `POST /<id>/versions/<vid>/restore`
  around a git repository per folder (`versions.ts`). A restore puts the
  sources, manifest and data of a version back as a new commit; `state/` is
  excluded from the repository, so what the user did is never rolled back.
- **Approvals** (`artifacts.db`, `POST /<id>/approvals`): reading `data/` or
  `state/` makes a chat untrusted under the source `artifact` — matched by
  pattern at check time, so an artifact created after the chat loaded taints
  too; outside hosts are reached only once the user approved each, per
  artifact; a refresh runs only when the schedule, the script's content (its
  hash) and the prompt are exactly the ones approved. `pending` on the summary
  says what waits, and the detail carries the script's source
  (`scriptSource`, cut at 20 KB with `scriptTruncated`) for the dialog.
- **The fetch proxy** (`POST /<id>/fetch`): a page reaches nothing itself
  (`connect-src 'none'`); the server makes the request. https only, GET and
  POST, exact approved hosts, no redirect to another host, no private or
  loopback addresses (every address the name resolves to is checked), no
  cookies, 15 s, 5 MB, and the user's `secrets.json` headers and query are
  added so neither the page nor the model sees them. The last good response
  is kept and served (`cached: true`) when the upstream fails.
- **Remote images** (`GET /<id>/image?url=<https url>`): the frame's CSP
  allows images only from the app, so a listing photo goes through the server
  too — an approved `connect` host, https only, no cross-host redirect or
  private address, an image told by its bytes (PNG, JPEG, WebP, GIF, AVIF),
  up to 10 MB, cached on disk and served with long cache headers. The
  runtime's `image(url)` helper returns that root-relative URL.
- **Map tiles**: `GET /tiles/<z>/<x>/<y>.png` fetches OpenStreetMap with the
  app's own User-Agent and caches them on disk (`tiles.ts`); the page never
  reaches OpenStreetMap itself.
- **Refresh**: a manifest may carry
  `refresh: { schedule, script?, prompt? }` (a cron pattern in the server's
  time zone, at least one of script and prompt). The app's own loop
  checks it every 30 s; the script runs first (Python, shell or Node by its
  extension) and its output goes into the agent prompt. Nothing runs until
  the user approves that exact config; the approval dialog shows the script's
  source (up to 20 KB).
- **Offline**: `GET /api/sync/artifacts` keeps the small summaries, each with
  what a device should prefetch so it can show an artifact the user has not
  opened: `data: { name, version }[]`, `stateVersion`, and
  `public: { path, version }[]`. The built pages can be megabytes, so the
  dataset never carries them: a device fetches each frame by its build id, each
  data file by its version, each public file by its version, and the state
  when `stateVersion` differs.
- **Export**: `GET /<id>/export` builds the standalone page (`buildExport`:
  data, state and `public/` inlined, state in `localStorage`, no fetch or
  ask) and returns it as a download.
- **In chats**: `artifact_create { id, title, description?, icon? }`
  scaffolds the folder and builds it, `artifact_check { id }` builds now,
  renders the page headlessly for a couple of seconds (system Chromium; a
  fake host answers the bridge from the folder and refuses `fetch` as
  offline) and reports the build errors, what the render reported, the
  current build's runtime errors and what awaits approval (both contained
  and both make an `artifact` card), `artifact_list` is read-only,
  and `artifact_refresh { id }` runs the approved refresh (asks in an
  untrusted chat). Every path a tool shows is absolute (`<agentDir>/artifacts/<id>/`),
  because pi's tools run in `<agentDir>/workspace`; `artifact_check` also
  warns when a stray relative write landed under the workspace or a nested
  `<id>/<id>` folder appeared. Writing under an artifact's folder is contained: `write`
  and `edit` there run without asking in an untrusted chat, except under
  `scripts/` and `.git/`, which go through the command checks. The app's
  `onCards` records which chats worked on which artifact (the card's tile
  opens the page next to the chat), and a refresh run continues the
  artifact's newest chat, or starts one.
- **The skill**: `agent/skills/artifacts/` teaches the folder, the runtime,
  the kit and the playbook's rules (data apart from the page, provenance on
  every row, opinions apart from facts, the reason next to a number, mobile
  first); it is trusted, and has no scripts.
