# Kemiri Assistant on NixOS

Use x86-64 Linux, flakes and a running local model with an OpenAI-compatible
chat endpoint. The model runs separately. The packaged server needs no Bun
install or build on startup. Android still has its own flake in `android/`.

## Install

Example host flake, assuming an existing `configuration.nix` and a clean
release checkout at `/srv/kemiri-assistant`. Use the host's own nixpkgs and
host name in an existing flake. The assistant input can also point to a
published release repository. Use a Git input, **not** `path:` on a working
installation: an unfiltered local directory can put secrets in the store.

```nix
{
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  inputs.assistant.url = "git+file:///srv/kemiri-assistant";
  outputs = { nixpkgs, assistant, ... }: {
    nixosConfigurations.server = nixpkgs.lib.nixosSystem {
      system = "x86_64-linux";
      modules = [
        ./configuration.nix
        assistant.nixosModules.default
        { services.kemiri-assistant.enable = true; }
      ];
    };
  };
}
```

Lock the inputs and switch to the new host configuration as usual. Then:

```sh
kemiri-assistant status
sudo kemiri-assistant pair
```

Open the **browser link**, not just `http://127.0.0.1:3000`. For a headless
host, forward loopback first (`ssh -L 3000:127.0.0.1:3000 server`). Links
work once for five minutes. Run `pair` again for a new one. Pairing tokens
stay out of the system journal.

In setup, enter the endpoint as seen from the server, for example
`http://127.0.0.1:11434/v1`. Choose **List models**, a chat model, **Test and
allow**, then **Continue**. The module sets the notes folder. Choose a name
and **Open chat**. Check **Settings → General → Tool isolation**.

For a foreground trial instead, run `nix run .` in a fresh checkout as an
ordinary account. Follow the printed link. `nix run . -- pair` and
`nix run . -- doctor` use the same private state under
`${XDG_STATE_HOME:-$HOME/.local/state}/kemiri-assistant`, not the system
service's data. Do not start both on the same port.

## Settings and phone

These are optional values inside `services.kemiri-assistant`:

```nix
port = 3000;
listenAddress = "127.0.0.1";
publicUrls = [ "http://127.0.0.1:3000" ];
timeZone = "Etc/UTC"; # otherwise the host zone or UTC
dataDir = "/var/lib/kemiri-assistant";
notesDir = "/var/lib/kemiri-assistant/notes"; # defaults to dataDir + /notes
programs = [ "browser" "plot" ]; # add "voice" for FFmpeg, or [] for none
# environmentFile = "/run/secrets/assistant.env";
```

Keep secrets out of Nix expressions. Use a root-only systemd environment
file, one `NAME=value` per line (see `web/.env.example`). Pass its absolute
name as a **string**. Don't override the signing key or module settings.
Use dedicated real directories, never symlinks. For a separate vault,
prepare a folder like `/srv/assistant-notes` writable by `kemiri-assistant`
outside the data directory and `/home`. The service cannot see home folders.

For Android, keep the listener on loopback. On a private tailnet with HTTPS
enabled run `tailscale serve --bg http://127.0.0.1:3000`. Add the printed
HTTPS origin without a trailing slash to `publicUrls`, keeping loopback.
A reverse proxy must preserve the original Host and port. Switch configurations
and use **Settings → Add a device**. Scan the QR code in the Android app.
The module opens no firewall ports. Do not expose the HTTP listener publicly.

## Update and recover

Before switching versions, run `sudo systemctl stop kemiri-assistant`.
Back up **all** of `dataDir` including dotfiles, SQLite
sidecars, `server.db.secret`, the box, `.agent-skill-accounts` and `.shipped`.
Keep the archive private. Back up any external vault and secrets separately.

Advance the release checkout, run `nix flake update assistant` in the host
flake, review the lock and switch normally. Start the service again if needed.
The immutable installation supplies the artifact dependencies and connector
sources. Built connectors and caches stay in private state. New shipped skills
replace old versions; local additions stay. Conflicting edits are saved in
`local-edits-*`. Numbered migrations run at startup. A `server.db.before-v*.db`
copy includes committed WAL data, not the other databases or files.

A system rollback **does not roll back data**. Stop the service and save the
current state first. If schemas changed, restore the matching pre-upgrade
backup into an empty directory with the original permissions and ownership
before starting the old generation. This loses later changes. Never overlay
an old database on newer WAL files. A newer schema can prevent startup.

## Problems and checks

Use `sudo kemiri-assistant doctor` and `sudo kemiri-assistant logs -n 80`.
A busy port is expected while running. `service install` and `update` belong
to source checkouts. On NixOS change the configuration and lock instead.

The system account has no capabilities, no privilege escalation, private
temporary files and devices, and a read-only system except for state and
notes. Keep unprivileged user namespaces available. Don't restrict namespace
creation or mount syscalls. `ProtectKernelTunables` and `ProtectKernelLogs`
together prevented a fresh proc mount in the VM (`Mount too revealing`).
The launcher includes `nix-store`; keep the Nix daemon and registered store
paths available for closure queries. Only selected tool closures enter the
fence. The network is shared. Disabling isolation gives tools server access.

From the release tree, `nix flake check` exercises setup, chat, a plot,
workers, isolation and restart in a NixOS VM.
`nix build --no-link .#upgrade-test` also boots again and installs a synthetic migration.
