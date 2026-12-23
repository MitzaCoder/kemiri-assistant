{
  pkgs,
  server,
  dataDir ? "",
  programs ? [
    "browser"
    "plot"
  ],
}:
let
  inherit (pkgs) lib;
  runtime =
    with pkgs;
    [
      bash
      coreutils
      findutils
      gawk
      gnused
      gnugrep
      gnutar
      gzip
      unzip
      curl
      gitMinimal
      ripgrep
      fd
      which
      bubblewrap
      nix
      go
      nodejs_24
      bun
    ]
    ++ lib.optional (builtins.elem "browser" programs) chromium
    ++ lib.optional (builtins.elem "plot" programs) (
      python3.withPackages (ps: [
        ps.matplotlib
        ps.lxml
      ])
    )
    ++ lib.optional (builtins.elem "voice" programs) ffmpeg;
in
pkgs.writeShellScriptBin "kemiri-assistant" ''
  set -eu
  umask 077
  export PATH=${lib.makeBinPath runtime}
  root=${server}/share/kemiri-assistant
  cd "$root/web"
  data=${lib.escapeShellArg dataDir}
  if [[ -z "$data" ]]; then
    data="''${XDG_STATE_HOME:-$HOME/.local/state}/kemiri-assistant"
  fi
  export HOME="$data" DATABASE_URL="$data/server.db" KEMIRI_ASSISTANT_AGENT_DIR="$data/agent"
  export KEMIRI_ASSISTANT_NOTES="''${KEMIRI_ASSISTANT_NOTES:-$data/notes}"
  export PORT="''${PORT:-3000}" HOST="''${HOST:-127.0.0.1}"
  export KEMIRI_ASSISTANT_PUBLIC_URLS="''${KEMIRI_ASSISTANT_PUBLIC_URLS:-http://127.0.0.1:$PORT}"
  case "''${1:-serve}" in
    pair) exec bun scripts/pair.ts ;;
    doctor) exec bun ../cli/kemiri-assistant.ts doctor ;;
    serve) ;;
    update|service) echo 'Update the flake input or enable services.kemiri-assistant in NixOS.' >&2; exit 1 ;;
    *) echo 'Usage: kemiri-assistant [serve|pair|doctor]' >&2; exit 1 ;;
  esac
  mkdir -p "$data"
  chmod 700 "$data"
  mkdir -p "$KEMIRI_ASSISTANT_NOTES"
  # Nix store modes are read-only. Make the incoming copy editable before syncing.
  incoming=$(mktemp -d)
  trap 'rm -rf "$incoming"' EXIT
  cp -R "$root/agent" "$incoming/"
  chmod -R u+w "$incoming/agent"
  node ${../docker/update-box.mjs} "$incoming/agent" "$KEMIRI_ASSISTANT_AGENT_DIR"
  cp --remove-destination "$incoming"/agent/*.example.json "$KEMIRI_ASSISTANT_AGENT_DIR/"
  rm -rf "$incoming"
  trap - EXIT
  export NODE_ENV=production BODY_SIZE_LIMIT="''${BODY_SIZE_LIMIT:-25M}"
  exec node --input-type=module -e '
    import { prepareServer } from "../cli/lib/bootstrap.ts";
    prepareServer("..", process.env, Number(process.env.PORT));
    await import("./server.mjs");
  '
''
