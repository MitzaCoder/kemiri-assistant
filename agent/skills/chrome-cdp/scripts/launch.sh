#!/usr/bin/env bash
# launch.sh — start Chrome/Chromium with remote debugging for the chrome-cdp
# scripts, or reuse a browser already listening on the port. Works on macOS
# and Linux (NixOS included).
#
# Usage:
#   launch.sh [--port 9222] [--headless | --headed] [--url URL]
#   launch.sh stop [--port 9222]
#
# The browser runs with a dedicated profile (Chrome refuses remote debugging on
# the default one) under ~/.cache/chrome-cdp/, so logins made there persist.
# Default mode: headed if a display is available, headless otherwise.
# Set CHROME_BIN to pick a specific browser binary.
set -euo pipefail
if [[ -n ${KEMIRI_ASSISTANT_BROWSER:-} ]]; then
  exec node "$(dirname "$0")/../lib/launch.mjs" "$@"
fi

port=9222 mode=auto url=about:blank action=start
while (($#)); do
  case "$1" in
    stop) action=stop ;;
    --port) port="$2"; shift ;;
    --headless) mode=headless ;;
    --headed) mode=headed ;;
    --url) url="$2"; shift ;;
    -h | --help)
      sed -n '2,/^set /p' "$0" | sed '$d; s/^# \{0,1\}//'
      exit 0
      ;;
    *) echo "launch.sh: unknown argument: $1" >&2; exit 1 ;;
  esac
  shift
done

profile="${XDG_CACHE_HOME:-$HOME/.cache}/chrome-cdp/profile-$port"
pidfile="$profile.pid"

listening() { curl -fsS --max-time 1 "http://127.0.0.1:$port/json/version" >/dev/null 2>&1; }

if [[ "$action" == stop ]]; then
  if [[ -f "$pidfile" ]] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then
    kill "$(cat "$pidfile")" && rm -f "$pidfile"
    echo "stopped the browser on port $port"
  else
    rm -f "$pidfile"
    echo "no browser started by launch.sh on port $port" >&2
    exit 1
  fi
  exit 0
fi

if listening; then
  echo "Chrome DevTools already listening on http://127.0.0.1:$port"
  exit 0
fi

find_browser() {
  if [[ -n "${CHROME_BIN:-}" ]]; then
    echo "$CHROME_BIN"
    return
  fi
  local app
  for app in "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
    "/Applications/Chromium.app/Contents/MacOS/Chromium"; do
    if [[ -x "$app" ]]; then
      echo "$app"
      return
    fi
  done
  command -v google-chrome-stable || command -v google-chrome ||
    command -v chromium || command -v chromium-browser
}

if ! browser="$(find_browser)"; then
  echo "launch.sh: no Chrome/Chromium found (set CHROME_BIN)" >&2
  exit 1
fi

if [[ "$mode" == auto ]]; then
  mode=headed
  if [[ "$(uname -s)" != Darwin && -z "${DISPLAY:-}" && -z "${WAYLAND_DISPLAY:-}" ]]; then
    mode=headless
  fi
fi

args=(--remote-debugging-port="$port" --user-data-dir="$profile"
  --no-first-run --no-default-browser-check)
[[ "$mode" == headless ]] && args+=(--headless=new)

mkdir -p "$profile"
nohup "$browser" "${args[@]}" "$url" >"$profile.log" 2>&1 &
echo $! >"$pidfile"
disown

for _ in $(seq 1 40); do
  if listening; then
    echo "Chrome DevTools on http://127.0.0.1:$port ($mode, pid $(cat "$pidfile"), profile $profile)"
    exit 0
  fi
  sleep 0.25
done
echo "launch.sh: browser did not open port $port within 10 s; log: $profile.log" >&2
exit 1
