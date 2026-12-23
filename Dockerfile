FROM docker.io/oven/bun:1.4.4@sha256:1d22548f177f4ff38e0c15baa3c2c46c6c2060ba2d1bc573bb4720b407548f1d AS bun
FROM docker.io/library/node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS base
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app/web

FROM base AS build
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY web/ ./
# Build in scratch state. Only the compiled app and dependencies leave this stage.
RUN BETTER_AUTH_SECRET="$(node -p 'crypto.randomBytes(32).toString("hex")')" \
    KEMIRI_ASSISTANT_PUBLIC_URLS=http://localhost:3000 DATABASE_URL=/tmp/build.db KEMIRI_ASSISTANT_AGENT_DIR=/tmp/box bun run build

# Translation compilers are not needed by the running server or artifact worker.
RUN rm -rf node_modules/@lix-js node_modules/binaryen

FROM base
# The fence grants /usr/bin, not /usr/local. Use the actual Chromium binary,
# not the distribution launcher (which depends on files outside the grants).
RUN apt-get update && apt-get install -y --no-install-recommends \
    bubblewrap ca-certificates chromium curl fd-find fonts-liberation git golang-go \
    python3-venv python3-matplotlib python3-lxml ripgrep unzip \
    && rm -rf /var/lib/apt/lists/* \
    && mv /usr/local/bin/node /usr/bin/node && ln -s fdfind /usr/bin/fd \
    && install -d -o node -g node -m 700 /data /notes
# Debian alternatives point through /etc, deliberately absent from tool mounts.
RUN set -e; for file in /usr/bin/awk /usr/bin/which /usr/lib/*/libblas.so.3 /usr/lib/*/liblapack.so.3; do \
    target=$(realpath "$file"); ln -sf "$target" "$file"; done
COPY LICENSE THIRD-PARTY-NOTICES /app/
COPY agent/ /app/agent/
COPY web/ ./
# Artifact builds use Vite, Svelte and their plugins at runtime.
COPY --from=build /app/web/node_modules ./node_modules
COPY --from=build /app/web/build ./build
COPY cli/ /app/cli/
COPY scripts/kemiri-assistant /app/scripts/kemiri-assistant
COPY docker/start.sh docker/update-box.mjs /app/
ENV KEMIRI_ASSISTANT_CONTAINER=docker NODE_ENV=production HOST=0.0.0.0 PORT=3000 BODY_SIZE_LIMIT=25M \
    DATABASE_URL=/data/server.db KEMIRI_ASSISTANT_AGENT_DIR=/data/agent \
    KEMIRI_ASSISTANT_NOTES=/notes KEMIRI_ASSISTANT_PAIRING_LOG=hint \
    CHROMIUM=/usr/lib/chromium/chromium
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD node -e 'const host = new URL(process.env.KEMIRI_ASSISTANT_PUBLIC_URLS.split(",")[0]).host; require("node:http").get("http://127.0.0.1:3000/.well-known/kemiri-assistant", {headers:{host}}, r => process.exit(r.statusCode === 200 ? 0 : 1))'
ENTRYPOINT ["sh", "/app/start.sh"]
