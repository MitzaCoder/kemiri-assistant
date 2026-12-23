# Kemiri Assistant

Kemiri Assistant runs on a Linux computer and connects a local AI model to your notes, tasks and phone.

- Ask questions about your Markdown notes or have the assistant edit them.
- Set reminders and schedule recurring tasks.
- Browse the web and turn a conversation into a small interactive page, like a trip planner.
- Continue a chat on your phone. Review risky commands before approving them.

This first version is for **one owner and local models**. Keep it off the public
internet and shared networks: a paired device can grant file access and run
commands. The guard can miss risks. This release hasn’t been tested on a
real phone, ARM or macOS.

[Docker Compose](docs/COMPOSE.md) · [NixOS](docs/NIXOS.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

<img src="docs/chat-light.png" width="49%" alt="A sample picnic checklist in light mode"> <img src="docs/chat-dark.png" width="49%" alt="The same test chat in dark mode">

## Install and start

- Linux, Bash, Git, [Bun](https://bun.sh) 1.x and [Node.js](https://nodejs.org) 24.
  Bun installs and builds the app. Node runs the production server.
- A running **local** model with an OpenAI-compatible chat API. For example,
  start Ollama with a downloaded chat model, or llama.cpp with a loaded model.
  Aim for at least 16,384 tokens of **active context**. A fresh chat used
  [about 9,500 tokens](web/README.md#local-models) before the first question.

Clone this repository or unpack a release. From its top folder run:

```sh
scripts/kemiri-assistant serve
```

The first run downloads dependencies and builds the app. It creates a private
signing key, database and model settings without prompting. It listens only on
`http://127.0.0.1:3000`. If busy, set `PORT=3001` before the command.

1. On that computer, **open the browser pairing link from the terminal**.
   The plain address only shows instructions. Keep logs private. The link
   works once for five minutes. For another, run `scripts/kemiri-assistant pair`.
2. Enter `http://127.0.0.1:11434/v1` for Ollama or the address of the
   local server (often `http://127.0.0.1:8080/v1` for llama.cpp). Enter a
   key only if needed. **List models**, pick a chat model, then **Test and
   allow**. This sends a short message and may load the model. Check the
   context and image settings, add other models if wanted, then **Continue**.
3. Check the notes path before granting read and write access. Choose a
   folder under the server account's home, or skip to keep `~/Notes`.
   Keep Kemiri or enter a name, select **Open chat**, and send “Hello”.

Changes save immediately. Return to **Settings → General → Local setup**
to change the model or folder. Files aren't moved. See [model details](web/README.md#local-models).

**Optional programs** in setup and `scripts/kemiri-assistant doctor` explain
what is missing. For tools, install **bubblewrap 0.8.0 or newer** with security
updates. On Ubuntu 24.04, 26.04 or Debian 13, run these before `serve`:

```sh
sudo apt update
sudo apt install bubblewrap bash findutils coreutils mawk python3-matplotlib python3-lxml curl git unzip ripgrep
scripts/kemiri-assistant doctor
```

Node 24 must be available as `/usr/bin/node`, not just in a version manager.
On Ubuntu 24.04, a denied UID mapping needs the [AppArmor profile](web/README.md#apparmor-on-ubuntu-2404).
Do not turn off isolation. On Ubuntu 22.04 the default package is too old:
upgrade the system or install a current non-setuid Bubblewrap.
See [tool isolation](web/README.md#tool-isolation) for security updates,
Go 1.24+ for skills and a browser for previews and chat.

Voice, transcription, push and maps aren't needed for chat. See
[optional settings](web/.env.example) and [voice](docs/VOICE.md).

**Romania only:** `carburanti`, `cfr-trains`, `interregional`, `olx` and `vremea`.

## Phone and automatic start

There is no ready Android app to download yet. [Build it yourself](android/README.md#build-and-run),
or open the web app in the phone's browser. Both need a private HTTPS address.
With [Tailscale configured](docs/COMMAND.md), stop the server with Ctrl+C
and run `scripts/kemiri-assistant serve --tailscale`. From the paired local browser,
open **Settings → Add a device** and scan the QR code in the phone app.
For terminal pairing, set `KEMIRI_ASSISTANT_PUBLIC_URLS` to the printed
HTTPS address when running `scripts/kemiri-assistant pair`. [Pairing and recovery](docs/AUTH.md).

To start at boot, stop the foreground server and run
`scripts/kemiri-assistant service install` (add `--tailscale` for the phone).
This installs a systemd user unit and requests lingering. Check with
`scripts/kemiri-assistant service status`. [Command reference](docs/COMMAND.md).

## Data, backup and updates

Stop the server before copying **`agent/`** (settings, keys, chats, apps and
files), **`web/local.db*`** (including the signing key), **`web/.env`** if
present, and **the notes folder**. Keep the backup private. Restore them to
the same paths before restarting. Custom locations are in the environment
or `web/.env`. Use a separate notes folder, never the installation directory.

From a Git clone, back up and run `scripts/kemiri-assistant update` to pull,
build and restart the installed service. Startup backs up SQLite before
applying any new migrations. For foreground use, start it again
with `serve`. An unpacked release needs a fresh download and data restore.

## Licence

[MIT](LICENSE), copyright © 2026 Mihai Saru. Third-party licences are in `THIRD-PARTY-NOTICES`, and the Android app
shows its own part under Settings → About.
