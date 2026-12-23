# Kemiri Assistant with Docker Compose

Use a current Linux Docker Engine with Compose v2 or newer. Tested on
amd64, Docker Engine 29.5.2 without AppArmor and 29.10.2 with AppArmor.
On **Ubuntu or Debian**, do the [AppArmor setup](#apparmor) first. Both base images are pinned
multi-architecture images; arm64 is untested. Allow about 12 GB for the
build, plus space for chats, files and backups. No GPU is needed here:
the model runs separately. Use a fresh checkout, not a development box.

## Start and pair

From the repository root:

```sh
docker compose up -d --wait
docker compose ps
docker compose logs assistant | grep -E 'Tool isolation|Tools disabled|Pair a device'
docker compose exec assistant bun run pair
```

Wait for `healthy` **and** `Tool isolation: on`. Health checks the server,
not the model or tools. Open the printed browser link on this computer
(`http://localhost:3000`); the credential expires in five minutes. Run
`pair` again for each device. Logs give only the instruction, not the link.

Compose reads an optional `.env` **at the repository root**, not `web/.env`.
Set it before starting, or re-run `docker compose up -d` after changes:

```dotenv
PORT=3000
KEMIRI_ASSISTANT_TIME_ZONE=Europe/Bucharest
# NOTES_DIR=/absolute/path/to/an/existing/vault
# KEMIRI_ASSISTANT_PUBLIC_URLS=https://assistant.example.org
```

- By default a Docker volume holds notes. A bind mount replaces that view;
  it does not migrate notes. With ordinary rootful Docker, the process is
  UID/GID 1000. Use a dedicated existing folder writable by that UID (or a
  filesystem ACL), not a whole home. Tools can read and change the vault.
  Rootless UID mappings differ; prefer managed volumes there.
- Only host loopback is published. For the phone, use an HTTPS reverse
  proxy with a trusted certificate on a private network, forwarding the
  original Host to `127.0.0.1:3000`. For example, on a configured tailnet:
  `tailscale serve --bg http://127.0.0.1:3000`. Put the exact resulting
  HTTPS origin in `KEMIRI_ASSISTANT_PUBLIC_URLS` (no trailing slash),
  recreate the service and pair again. Keep the loopback address in the
  comma-separated list to use both. Use HTTP only on loopback. Forward
  the original Host including any non-default port.
- Use only a local model. On Linux Docker the host is
  `host.docker.internal`, **not** `localhost`. For example use
  `http://host.docker.internal:11434/v1` or a private LAN address. The
  model server must listen on an interface reachable from the bridge;
  allow only trusted clients through its firewall. Test from inside with
  `docker compose exec assistant curl -fsS http://host.docker.internal:11434/v1/models`.
  The shared tool network can also reach this endpoint.

In **Local setup → Connect a local model**, enter the OpenAI-compatible
address, select **List models**, choose a model, then **Test and allow**.
Wait for **Test reply received**. Check the context limit, then select
**Continue**. Compose supplies the notes mount, so setup skips the folder
picker. On **Name the assistant**, choose a name and select **Open chat**.

## Back up and update

The `state` volume at `/data` includes `server.db.secret`, `server.db`, the box,
chats, artifacts and hidden **plaintext** skill accounts. Back it up whole,
plus `/notes` and the Compose configuration. Store copies encrypted.
Personal skills and `AGENTS.local.md` stay in the box. Edits to a bundled
skill or `AGENTS.md` remain active until the image changes that item.
Then the image wins. The server moves conflicting edits to a unique
`/data/local-edits-*` folder outside the tool grants and logs the path.
Copy the saved folder out with `docker compose cp assistant:/data/local-edits-XXXXXX .`
using that exact name. Give a personal skill its own directory, and keep
personal instructions in `AGENTS.local.md` to avoid conflicts. On the first
upgrade from an image without a baseline, different versions are saved too.
Account connectors always build from the image, never from the writable box.

```sh
umask 077
docker compose stop
docker compose run --rm --no-deps -T --entrypoint tar assistant -czf - /data /notes > assistant-backup.tgz
tar -tzf assistant-backup.tgz >/dev/null
# Update the checkout to the desired release, keeping its Compose project name.
docker compose up -d --build
docker compose ps
```

The server prepares the database on first start. On an upgrade with new
numbered migrations it first saves `/data/server.db.before-v…db` in the same
volume. Check the startup log for its exact name. Keep a separate offline
backup too. The first update from an older Compose installation moves its
signing key to `server.db.secret` without changing the value.

`docker compose down` keeps volumes. **Never add `-v`** unless erasing
all managed data. Restore a trusted backup into empty volumes at the same
release with `docker compose run --rm --no-deps -T --entrypoint tar assistant -xzf - -C / < assistant-backup.tgz` before starting. Never restore over a live vault.

## If tools are disabled

Check **Settings → General → Tool isolation** and the startup log. If setup
fails, tools stay blocked. Allowing host access is **not** a fix. An explicit
choice to turn isolation off survives restarts with a persistent warning.
Tools then run as the server user *inside the container*: they can access
and change chats, databases, notes, models, skill credentials and the signing
secret, and can reach network services. They do not gain access to arbitrary
host files outside the container's mounts. Re-enable isolation in Settings
and rotate exposed credentials.
Use a Linux kernel allowing nested unprivileged user namespaces. A locked
down NAS or an enclosing container may prevent this; use a Linux VM instead.

- No capabilities, privilege escalation, Docker socket or host network.
  The native syscall allowlist replaces Docker's filter. In particular it
  allows namespace creation and mount operations for bubblewrap, exposing
  those kernel interfaces to the server. It still blocks, for example,
  module loading, BPF, keyrings and ptrace. `SYS_ADMIN`, disabling seccomp
  and privileged mode are unnecessary.
- Docker's `systempaths=unconfined` removes the usual masked and read-only
  system paths, including proc and some sysfs entries. Ordinary filesystem
  permissions still apply. Without this exception the kernel refused the
  private proc mount even with seccomp disabled. The fence does **not**
  bind the server's proc into a tool. On rootless Podman 6.1.4 the smaller
  `--security-opt 'unmask=/proc/*'` alone worked with its default seccomp
  profile. Use `podman build --format docker` to retain image health checks.
  Rootful Podman 5.7.0 also needed only the proc exception. Rootless Docker
  29.5.2 accepted the same two exceptions as rootful Docker. These last
  two checks covered only bubblewrap launch, not the full service.

## AppArmor

With Docker Engine on Ubuntu or Debian, `docker-default` blocks bubblewrap's
first mount. From the repository root, install the profile on the **Docker
host** and select it for just this service. These commands assume Docker
access and a fresh root `.env` or one without a `COMPOSE_FILE` setting:

```sh
sudo install -m 0644 docker/kemiri-assistant /etc/apparmor.d/kemiri-assistant
sudo apparmor_parser -r -W /etc/apparmor.d/kemiri-assistant
printf '\nCOMPOSE_FILE=compose.yaml:compose.apparmor.yaml\n' >> .env
docker compose up -d --wait
docker compose logs assistant | grep 'Tool isolation: on'
```

Keep the `.env` line for future commands. Repeat the first two commands
when the profile changes. No daemon restart or system-wide sysctl change
is needed. The enforcing profile permits user namespaces and bubblewrap's
staging mounts and root switches. Its capability rules do **not** give the
container capabilities: Compose still drops all of them. They allow the
launcher to set up and lock down a nested namespace. Do not substitute
an unconfined profile. See [Docker's profile instructions](https://docs.docker.com/engine/security/apparmor/)
and [Ubuntu's namespace restrictions](https://documentation.ubuntu.com/release-notes/24.04/)
(consulted 2026-12-22).
