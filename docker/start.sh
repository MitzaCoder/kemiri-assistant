#!/bin/sh
set -eu
umask 077
box=$KEMIRI_ASSISTANT_AGENT_DIR
node /app/update-box.mjs /app/agent "$box"
cp /app/agent/*.example.json "$box/"
# Adopt the original Compose key without signing existing devices out.
if [ -f /data/auth-secret ] && [ ! -e "$DATABASE_URL.secret" ]; then
    mv /data/auth-secret "$DATABASE_URL.secret"
fi
PI_CODING_AGENT_DIR="$box" bun -e '
    import { isolationStatus, isolationErrors } from "./src/lib/server/pi/tool-fence.ts";
    const status = isolationStatus({workspace: "/tmp"});
    if (status === "on") console.log("Tool isolation: on");
    else if (status === "off") console.warn("Tool isolation: off by explicit choice. Tools can access server data and credentials.");
    else console.error("Tools disabled:", isolationErrors[status], "On Docker with AppArmor, follow docs/COMPOSE.md (AppArmor).");
'
exec node --input-type=module -e '
    import { prepareServer } from "../cli/lib/bootstrap.ts";
    prepareServer("/app", process.env, Number(process.env.PORT));
    await import("./server.mjs");
'
