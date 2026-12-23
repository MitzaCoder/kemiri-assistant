#!/bin/sh
# From the checkout root after docker compose up -d. No project volumes or ports.
set -eu
engine=${ENGINE:-docker}
image=${IMAGE:-$(docker compose images -q assistant | sed -n '1p')}
: "${image:?Start the Compose service before testing its image}"
if [ "$engine" = podman ]; then
    set -- --security-opt 'unmask=/proc/*'
else
    set -- --init --security-opt seccomp=./docker/seccomp.json --security-opt systempaths=unconfined
fi
"$engine" run --rm -i "$@" --network none --cap-drop ALL --security-opt no-new-privileges \
    -v "$PWD/scripts/exercise-install.py:/tmp/exercise-install.py:ro" \
    -e KEMIRI_ASSISTANT_PUBLIC_URLS=http://localhost:3000,https://assistant.test --entrypoint sh "$image" -se <<'TEST'
start() {
    sh /app/start.sh >/tmp/server.log 2>&1 &
    pid=$!
    for i in $(seq 1 60); do
        if curl -fs http://localhost:3000/.well-known/kemiri-assistant >/dev/null; then return; fi
        kill -0 "$pid" 2>/dev/null || return 1
        sleep 0.5
    done
    return 1
}
stop() { kill "$pid"; wait "$pid"; }
box=/data/agent
# Simulate a volume from before Compose and native startup shared the same key path.
umask 077
node -e 'process.stdout.write(crypto.randomBytes(32).toString("hex"))' > /data/auth-secret
cp /data/auth-secret /tmp/original-key
start
cmp /tmp/original-key "$DATABASE_URL.secret"
/app/scripts/kemiri-assistant pair >/dev/null
bun run pair >/dev/null
TEST_ORIGIN=http://localhost:3000 TEST_CLI=/app/scripts/kemiri-assistant python3 /tmp/exercise-install.py --approval-only
stop
mkdir "$box/skills/custom"
echo personal >"$box/skills/custom/SKILL.md"
for id in internet-search interregional; do echo edited >>"$box/skills/$id/main.go"; done
echo edited >>"$box/AGENTS.md"
start
cmp /tmp/original-key "$DATABASE_URL.secret"
failed=0
for file in skills/custom/SKILL.md skills/internet-search/main.go skills/interregional/main.go AGENTS.md; do
    grep -Eq '^(edited|personal)$' "$box/$file" || { echo "Lost $file"; failed=1; }
done
# The connector builder resolves ../agent/skills from the web root, not the box.
for id in internet-search interregional; do
    installed="../agent/skills/$id/main.go"
    test -f "$installed" && test ! -w "$installed" || exit 1
    if grep -q '^edited$' "$installed"; then exit 1; fi
done
stop
bun -e 'import {setIsolation} from "./src/lib/server/pi/isolation-setting.ts"; setIsolation("/data/agent", false)'
if start; then
    grep -q 'Tool isolation: off' /tmp/server.log || { echo 'No warning'; failed=1; }
    stop
else
    echo 'Could not restart with isolation off'
    failed=1
fi
exit "$failed"
TEST
