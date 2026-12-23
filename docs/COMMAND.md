# The `kemiri-assistant` command

`scripts/kemiri-assistant` is the command. With no subcommand it is still pi in a
terminal, in the box (`kemiri-assistant` or `kemiri-assistant pi`, `agent/` as its agent dir,
`agent/workspace` as its cwd); the subcommands below are the server's.

### `kemiri-assistant serve [--tailscale] [--port <n>] [--https-port <n>] [--force] [--build]`

Runs the production server on `127.0.0.1` (default port 3000, or `PORT`), with
`KEMIRI_ASSISTANT_PUBLIC_URLS` and `BETTER_AUTH_SECRET` from the environment or
`web/.env` when set. Otherwise it uses the loopback address and a private
key next to the SQLite file. It installs dependencies and builds the web app when
there is no build yet; `--build` rebuilds.

With `--tailscale` it publishes that loopback port with
`tailscale serve --bg --https=<https-port> http://127.0.0.1:<port>`, then:

- adds the `https://<machine>.<tailnet>.ts.net:8443` URL to `KEMIRI_ASSISTANT_PUBLIC_URLS` by default,
  the list of routes (and origins) the app trusts;
- waits until `/.well-known/kemiri-assistant` on the tailnet URL answers with the same
  server `id` as on loopback, so a route that fronts another server is not
  trusted;
- removes the mapping when the server stops (Ctrl-C, SIGTERM, or the server
  exiting on its own), so nothing keeps serving a dead port.

The HTTPS port is 8443. If something else holds 8443 — a proxy, another
service — pass `--https-port 9443` (or set `KEMIRI_ASSISTANT_HTTPS_PORT`). The route
then is `https://<machine>.<tailnet>.ts.net:9443`. If the port already has a
Tailscale Serve mapping to something else, `serve` refuses rather than take
it over; `--force` replaces it.

Tailscale setup once: `tailscale up`, enable MagicDNS and HTTPS certificates
in the [admin console](https://login.tailscale.com/admin/dns), and allow your
user to run Serve:

```sh
sudo tailscale set --operator=$USER
```

`kemiri-assistant doctor` says which of these is missing; it never changes Tailscale
itself.

### `kemiri-assistant pair [options…]`

Mints a one-time pairing link for a new device and prints it (QR code
included, for the Android app). It wraps `bun run pair` in `web/`,
so the pair options and help are that script's: `kemiri-assistant pair --help`.
Settings → Add a device does the same from a device already paired, and a
server with no paired device prints a link at start.

Pairing replaces the password (`AUTH.md`): there is one owner, no email
flow, and every route is closed until a session exists. Recovery, with no
device left, is `kemiri-assistant pair` on the server.

### `kemiri-assistant service install|uninstall|status`

Runs `kemiri-assistant serve` as a user service: a systemd user unit
(`~/.config/systemd/user/kemiri-assistant.service`) with lingering enabled, so it
starts at boot and keeps running while you are logged out, or a macOS
LaunchAgent (`~/Library/LaunchAgents/dev.kemiri-assistant.serve.plist`, logs in
`~/Library/Logs/kemiri-assistant.log`).

```sh
kemiri-assistant service install --tailscale     # writes, enables, starts, lingers
kemiri-assistant service status                  # installed? running? lingering? stale?
kemiri-assistant service uninstall               # stops it and removes the unit
```

The unit runs the same `scripts/kemiri-assistant serve …` a terminal would, so install
again after moving the checkout. systemd logs:
`journalctl --user -u kemiri-assistant.service -f`.

### `kemiri-assistant update [--no-build] [--no-restart]`

For a git checkout: `git pull --ff-only`, `bun install`, `bun run build`, then
restarts the installed service. The server migrates SQLite automatically at startup. Existing
files get a private backup beside them before a migration. A failed migration
rolls back; fix the reported problem before retrying. Never lower the version
number to run an older program. Restore the matching full backup instead.

### `kemiri-assistant doctor`

Reports, with a next step for each:

- the box (`agent/`), its `AGENTS.md`, `settings.json`, `models.json`;
- Bun and Node; Go, ffmpeg and Chromium (warnings: the skills, voice and
  previews want them);
- Tailscale: installed, logged in, a MagicDNS name, HTTPS certificates, and
  whether your user may run `tailscale serve`;
- every model server in `agent/models.json` with a `baseUrl` (it asks
  `/models`);
- tool isolation, Python, the vault, `.env`, the public routes (`KEMIRI_ASSISTANT_PUBLIC_URLS`, and whether any
  is not HTTPS), the auth secret and the database, and whether the server
  port is free.

It changes nothing. The exit code is 1 only when Kemiri Assistant cannot start at all
(no box, no Bun, no Node); Tailscale and the optional tools are warnings.

### Naming the assistant

In **Settings → General → Assistant name** on the web or Android, enter one
word of up to 24 letters. Edits save automatically. Clear the field to restore
**Kemiri**. The box shares this name with the web and Android apps and
with other devices on their next sync. Old messages and recordings stay as
they were. The product is **Kemiri Assistant**, whatever name the assistant uses.

### The terminal

`kemiri-assistant` with no arguments starts the pi CLI installed under
`web/node_modules` through the same launcher. While isolated, it can read
skills and work in the workspace but has no server credentials, model
configuration, shared name or session history. Its private settings disappear
on exit. It does not load the web command guard.

## Tests

```sh
bun test cli                    # the command, with a fake tailscale/systemctl on the PATH
cd web && bun run test:unit -- --run --project server
cd web && bun run check && bun run lint
cd android && ./gradlew testDebugUnitTest
```

The CLI tests never call Tailscale or install a service: they use fakes and
temp directories. `scripts/notices.mjs` at the root regenerates
`THIRD-PARTY-NOTICES` and the APK's notices asset after a dependency change.


## Testing installed commands

After a production build, `bun test cli` also runs `scripts/test-serve.sh`
when Node, Python 3 and bubblewrap are available. It starts an isolated copy
on a free port, pairs, and approves a tool over both loopback and a simulated
TLS-terminating proxy. The same test provider runs in `docker/test-restart.sh`
and `nix flake check`. The approval must go through the web command: the
native JSON API alone does not exercise SvelteKit's same-origin check.
