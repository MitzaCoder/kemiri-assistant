#!/usr/bin/env bash
# Run from the checkout root after building web/. Use only disposable state.
set -euo pipefail
scratch=$(mktemp -d)
cleanup() {
    if [[ -n ${pid:-} ]]; then
        kill "$pid" 2>/dev/null || :
        wait "$pid" || :
    fi
    rm -rf "$scratch"
}
trap cleanup EXIT
mkdir -p "$scratch"/{Notes,agent/skills,scripts,web}
cp -R cli "$scratch/"
cp scripts/{kemiri-assistant,exercise-install.py} "$scratch/scripts/"
cp agent/{AGENTS.md,*.example.json} "$scratch/agent/"
cp -R web/{server.mjs,build,package.json,scripts,src,tsconfig.json} "$scratch/web/"
ln -s "$PWD/web/node_modules" "$scratch/web/node_modules"
cd "$scratch"
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
origin=http://127.0.0.1:$port
scratch_env=(env -i HOME="$scratch" PATH="$PATH" PORT="$port" KEMIRI_ASSISTANT_NOTES="$scratch/Notes"
    KEMIRI_ASSISTANT_PUBLIC_URLS="$origin,https://assistant.test" KEMIRI_ASSISTANT_PAIRING_LOG=hint)
"${scratch_env[@]}" scripts/kemiri-assistant serve >server.log 2>&1 &
pid=$!
for _ in {1..120}; do
    if grep -q 'Kemiri Assistant is serving on' server.log; then
        "${scratch_env[@]}" TEST_ORIGIN="$origin" TEST_CLI=scripts/kemiri-assistant python3 scripts/exercise-install.py --approval-only
        exit 0
    fi
    kill -0 "$pid" || exit 1
    sleep .25
done
echo 'The disposable server did not start.' >&2
exit 1
