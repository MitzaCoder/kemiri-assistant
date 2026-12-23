# Authentication

One owner pairs all devices. A device gets in with a one-time pairing
link minted on the server or on a device already in, not with an email and a
password. The sign-in step is gone; what was built before it stays — deny by
default, sessions, devices and revoke, push owned by the user, the bearer only
to the server's own routes.

- **The owner** is one better-auth user the server makes on first start; no
  email, no password, no `bun run user`. `ensureOwner`
  (`src/lib/server/auth/owner.ts`) runs on start (`init` in `hooks.server.ts`)
  and from `bun run pair`, and is idempotent. The row carries a placeholder
  email (`owner@kemiri-assistant.invalid`) because better-auth stores one for every user;
  nobody signs in with it and it is never shown or mailed. better-auth stays
  the session engine (sessions, the bearer plugin, sign-out, the rate limiter);
  its email and password sign-in is not configured at all.
- **A pairing token** is 256 random bits, base64url, one use, five minutes, kept
  hashed (SHA-256) in `pairing_token`. It is minted by `bun run pair` on the
  server (the `kemiri-assistant pair` command wraps it), by Settings → Add a device on a
  paired device, and printed at start while no device is paired. Spending it is
  one conditional `UPDATE`, so two devices cannot use one link.
- **Links.** For a browser, `https://<route>/pair#token=<token>`: the fragment
  never reaches a server log; the page exchanges it and strips it from history.
  For the Android app, which the phone's camera opens from a QR code,
  `kemiri-assistant://pair?server=<route URL>&id=<server id>#token=<token>`. `bun run pair`
  and Add a device show both, the app link as a QR code. The custom scheme lives
  in one place, `PAIR_URL_SCHEME` (`src/lib/server/pairing/links.ts`), because it
  changes with the project's name.
- **Exchange**: `POST /api/auth/pair` with JSON `{ "token", "deviceName" }`, a
  better-auth endpoint (`src/lib/server/pairing/plugin.ts`), so the answer sets
  the session cookie and, through the bearer plugin, the `set-auth-token`
  header, as sign-in did. `401` for a token that is wrong, used or expired;
  rate-limited to 5 tries a minute per address. `deviceName`, when the app sends
  one, becomes the session's user agent, so Settings shows "Android" instead of
  the full string. Everything after it is as before: the bearer on every call,
  `401` with `WWW-Authenticate: Bearer` when the session ended, sign-out at
  `/api/auth/sign-out`, devices at `/api/devices`.
- **The server's description**, public: `GET /.well-known/kemiri-assistant` answers
  `{ "id", "name", "version", "routes": [{ "url", "kind" }] }`. `id` is 16 random
  bytes, base64url, made once and kept in `server_identity`; `name` is
  `KEMIRI_ASSISTANT_SERVER_NAME` (default `Kemiri Assistant`); `version` is the app's `package.json`
  version; `routes` are the URLs it is reachable at (`kind`: `tailscale`,
  `custom`, `lan`, `loopback`), from `KEMIRI_ASSISTANT_PUBLIC_URLS` (comma-separated;
  `kemiri-assistant serve --tailscale` adds its `ts.net` URL). Unset, it falls back to the
  dev server, `http://localhost:5173`. A client checks `id` before it sends a
  token or a session to any route.
- **The Android app** keeps, per server, its `id` and its routes from the
  description (refreshed on each connection), uses the first route that
  answers with the right `id`, and sends the bearer only to those routes.
- **Routes are HTTPS** (`tailscale serve` gives the tailnet one), loopback
  aside. Every route is an origin the app trusts: better-auth's origin check
  (`baseURL` as `{ allowedHosts, fallback }` plus `trustedOrigins`) and
  SvelteKit's (`csrf.trustedOrigins` in `vite.config.ts`) both follow
  `KEMIRI_ASSISTANT_PUBLIC_URLS`.
- **Recovery**: with no device left, run `bun run pair` on the server.

### What `tailscale serve` forwards

Read from Tailscale's source (2026-10-22), `ipn/ipnlocal/serve.go`, the reverse
proxy's `Rewrite` and `addProxyForwardedHeaders`:

- the `Host` header is **preserved** (`r.Out.Host = r.In.Host`), so the backend
  sees the public name (`<server>.<tailnet>.ts.net`), not `127.0.0.1`;
- `X-Forwarded-Host: <public host>`, `X-Forwarded-Proto: https` when Tailscale
  terminated TLS, and `X-Forwarded-For: <tailnet address>` are **set** (not
  appended), overwriting anything the client sent.

The production server looks up the original Host (including the port) in
`KEMIRI_ASSISTANT_PUBLIC_URLS` before SvelteKit checks remote commands. It
rejects unknown hosts and any supplied Origin that does not match that route.
Forwarding headers cannot select another route. A reverse proxy must preserve
Host, as Tailscale Serve does. Native clients may omit Origin.

## What is built

- **Single owner.** `ensureOwner` makes the one better-auth user on first start;
  no sign-up, no email flow, no password. `src/lib/server/auth/users.ts` and
  `scripts/user.ts` are gone, with `bun run user`; `bun run pair` replaces it.
- **Deny by default.** `handleAuth` in `src/hooks.server.ts` sits after the
  session is read. Without a session it answers `401` (JSON, with
  `WWW-Authenticate: Bearer`) for `/api` and the remote functions
  (`/_app/remote/…`), and `303` to `/pair?redirect=…` for pages. The only
  exceptions are the `PUBLIC` list, each entry with its reason beside it:
  `/pair`, `/.well-known/kemiri-assistant`, better-auth's `/api/auth` endpoints, the PWA
  manifest, the service worker and the offline page. A route added later is
  private by default.
- **Pairing.** `/pair` (a public page) reads the token from its fragment,
  exchanges it with `authClient`-free `fetch` to `/api/auth/pair`, strips the
  fragment from the address bar, and returns the visitor to the path in
  `redirect`, which is only ever a local path (`#lib/auth/redirect`). Without a
  token it says how to get a link. Settings → Add a device calls
  `#lib/pairing.remote`'s `createPairing` and shows the app link as a QR code
  (`#lib/components/QrCode.svelte`) and the browser links as copyable text.
- **Better-auth settings** (`src/lib/server/auth/options.ts`): rate limiting is
  forced on in every environment (120 requests a minute per address, 5 for
  pairing, kept in process memory), cookies always carry `Secure`
  (`advanced.useSecureCookies`, `cookiePrefix: kemiri-assistant` to avoid
  cookies shared with another service on a different port), the `bearer` plugin is loaded for the Android
  app, and the `kemiri-assistant-pairing` plugin adds the exchange. The app refuses to
  start without `BETTER_AUTH_SECRET` (`src/lib/server/auth.ts`).
- **The server CLI** (`scripts/pair.ts`, `bun run pair`): makes the owner if
  needed, mints a token, and prints a browser link for every route plus the app
  link as a terminal QR code. It reads `DATABASE_URL` and `KEMIRI_ASSISTANT_PUBLIC_URLS`
  from the environment or `.env`.
- **Start.** `init` makes the owner and, while no session exists, prints the
  same links; a fresh server can therefore be reached without opening a shell
  twice.
- **Migrations.** Numbered SQLite migrations create the auth and pairing
  tables before requests are accepted.
- **Devices.** Settings → This device lists the owner's sessions with their
  last use and revokes one (`#lib/server/auth/devices`, `#lib/devices.remote`);
  the current session is signed out with the button instead. Revoking deletes
  the `session` row, which is what the bearer token resolves to as well. The
  Android app reads the same list from `GET /api/devices` (epoch
  milliseconds) and revokes with `DELETE` `{ "id" }`; it refuses to revoke its
  own session, which signs out with `/api/auth/sign-out` instead.
- **Push belongs to the user.** `push_subscription` and `push_fcm_token` carry
  a `user_id` and `session_id`. The session foreign key cascades on sign-out
  or revoke. Expired registrations are pruned before broadcasting. The
  session migration discards old registrations that cannot be attributed
  safely to a session. Reopen each client to register again. Now registering and removing are scoped to the signed-in owner, and
  only the owner's devices are sent to, background work included. The startup
  migration (`src/lib/server/db/push-ownership.ts`) deleted the rows
  registered before auth and reshaped the tables; the current database's
  `user_version` records that it ran. The sync devices' tokens, which only
  ever got a data-free nudge, are cleared by a `sync.db` migration
  (`src/lib/server/sync/store.ts`); that app registers again after pairing.
- **`/demo` is gone**, with its open sign-up form.
- **The test over every route** (`src/hooks.server.spec.ts`) walks
  `src/routes/**` and every `*.remote.ts`, builds the URLs SvelteKit would
  (including the remote hashes), and calls each through the real `handle`
  without a session. Anything outside `PUBLIC` that answers fails the test. It
  also checks the `PUBLIC` list stays short and that `/demo` is gone.
- **Background work runs as the owner.** The scheduler, triage and reminders
  have no request; they push to every stored device, which are the owner's.

Auth keeps unpaired devices out. Tool isolation, not authentication or
command checks, hides the database and `.env` from the agent. A paired
device can explicitly disable isolation for this server. See “Tool isolation”
in `web/README.md`.

## The API the Android app needs

The server is the same; only the session travels differently. A spec,
`src/lib/server/auth/bearer.spec.ts`, pairs through the real handler and pins
the contract below: the token header, that it resolves as a bearer, a token
that is wrong or used being a 401, and sign-out needing the JSON content type.

- **Pair**: `POST {route}/api/auth/pair` with `Content-Type: application/json`
  and `{ "token": "…", "deviceName": "…" }`, where the token is the fragment of
  the app link the QR code carried. A 200 response carries the signed session
  token in the **`set-auth-token` response header** (the JSON body's `token` is
  the raw session token and is not what the bearer plugin verifies). A wrong,
  used or expired token is `401`; too many tries is `429`, with `Retry-After`.
  The response also sets the browser cookie, which the app can ignore.
- **Every call**: `Authorization: Bearer <set-auth-token value>`. The bearer
  plugin turns it into the session for `/api/…` and for the event stream;
  one OkHttp interceptor in `AssistantApi` covers both, and the event stream's
  client derives from the same one.
- **`401` with `WWW-Authenticate: Bearer`** means there is no session, or it
  expired or was revoked. It is not a permanent refusal: pause the
  notifications outbox, keep its events, and show the pairing screen. After
  pairing again, resume. `401` is already a retry, not `refusedForGood`.
- **Sign out**: `POST {route}/api/auth/sign-out` with the bearer header,
  `Content-Type: application/json` and an empty `{}` body. Without the JSON
  content type better-auth answers `415` and the session stays.
- **The token** goes in DataStore, in a file of its own (`Session.kt`), which
  `android:dataExtractionRules` and `android:fullBackupContent` leave out of
  cloud backup and device transfer (`res/xml/`). Its lifetime is a year,
  sliding when the app is used.
- **The server's description**: `GET {route}/.well-known/kemiri-assistant` (public) to
  check the server's `id` and to learn its `routes`. The app keeps the `id` and
  the routes per server, refreshes them on each connection, uses the first route
  that answers with the right `id`, and sends the bearer only to those routes.
- **Push registration** after pairing: authenticated `GET /api/push/unified`
  returns the VAPID `publicKey`. The phone passes it to UnifiedPush and
  posts `{endpoint, keys: {p256dh, auth}, locale, confirm}` to the same
  route. A new endpoint replaces this session's previous phone registration.
  `DELETE` removes it. See the web README for trusted origins.
- Optional Firebase builds use `POST /api/push/fcm` with
  `{ "token": "<FCM token>", "locale": "en" | "ro", "confirm": true }` and the
  bearer header; `DELETE` with `{ "token": … }` to turn it off. Tokens
  registered before auth were deleted; the app registers again after pairing.
- The **devices list** already includes Android sessions, since they are
  `session` rows like the web's; the app reads it from `GET /api/devices` and
  revokes one with `DELETE` (below).
- The **artifact WebView needs no cookie.** Its page loads from
  `https://appassets.androidplatform.net/api/apps/artifacts/…`, a local origin
  the app serves itself: every request goes through `shouldInterceptRequest`
  to `AssistantApi.resource`, which is the same OkHttp client and so sends the
  bearer header (`docs/ARTIFACTS.md`, "Threat model"). The same holds for
  images in a reply (Coil's loader is built on that client) and for a reply
  read aloud from the server (`BearerHttp` in `speech/SpeechService.kt`, for
  Media3's player). Nothing loads a server URL with no way to send a header,
  so the web side needed no change for the page.

## What the Android app does

`android` (`data/Session.kt`, `data/Api.kt`, `ui/auth/SignInScreen.kt`,
`ui/settings/Settings.kt`) is being changed from sign-in to pairing against this
contract; until that build, the app still signs in with the removed endpoint and
cannot pair.

- **Pairing** opens the app link (`kemiri-assistant://pair?server=…&id=…`), keeps the
  server address with the token from `set-auth-token` in its own DataStore file
  (`session`), which `res/xml/data_extraction_rules.xml` and `backup_rules.xml`
  leave out of backup and device transfer. The app checks the server's
  `/.well-known/kemiri-assistant` `id` before it sends the token.
- **Every call to the server** carries `Authorization: Bearer`: one
  interceptor on the shared OkHttp client, which the event streams, the
  WebView's page files, media and speech all derive from, and only for the
  configured server's exact origin (scheme, host and port, read per call). The
  token is a year of full access, so it never goes to another host: an image in
  a reply, a widget or a page loads through the same client with no session,
  and a 401 from such a host does not end the session. `SpeechService` judges
  each opened media URL the same way.
- **A 401** from a request that carried the session is not a refusal: the app
  keeps the token but marks the session ended, shows the pairing screen, pauses
  the notifications outbox (its batches stay in the outbox file) and treats a
  401 as "out of reach" in the offline queue, so nothing the user did is
  dropped. Pairing again resumes the outbox, re-registers push and the
  background sync (the server deleted the tokens from before auth), and syncs.
- **Signing out** ends the session on the server, unregisters this phone's push
  subscription and its sync nudge, and forgets the session; the pairing screen is the
  only way on.
- **Devices** are listed in Settings → This device, with revoke; this phone's
  own session signs out rather than being revoked.

## Production

`scripts/kemiri-assistant serve` defaults to loopback, `web/local.db` and a
private `local.db.secret` beside it. Keep the startup log private: the
browser link grants a session once for five minutes. Neither `/setup` nor
`/api/setup` is public. A new database records setup progress, not the
identity of the first visitor. Old databases without that marker bypass
setup. The same paired-device requirement applies in either case.

A production start sets:

- `KEMIRI_ASSISTANT_PUBLIC_URLS` — every URL the server is reachable at, comma-separated,
  no trailing slash. They are the origins the app trusts, what
  `/.well-known/kemiri-assistant` reports, and what pairing links are made for.
- `BETTER_AUTH_SECRET` — 32+ random characters (`openssl rand -base64 32`).
  The same secret must survive restarts; changing it signs every device out.
- `DATABASE_URL`, and `PORT`/`HOST`, `BODY_SIZE_LIMIT` as before. `node server.mjs`
  does not read `.env`.

## Keeping future features covered

- **Deny by default.** One `handleAuth` in `hooks.server.ts` answers 401
  (`/api`, remote functions) or redirects to `/pair` (pages) unless the path
  is on a short, explicit `PUBLIC` list. A new route is private without anyone
  thinking about it.
- **A test over every route.** It walks `src/routes/**` and every
  `*.remote.ts`, calls each without credentials through the real `handle`,
  and fails if anything outside `PUBLIC` answers; like `apps.spec.ts` for
  tools.
- **Background work runs as the owner.** The scheduler, triage and reminders
  have no request; they push only to the owner's devices.
- **Rules for `AGENTS.md`:** a public route needs a reason next to its
  `PUBLIC` entry; credentials never go in the agent's environment. Auth does
  not fence the agent itself; the OS launcher does.

## Later: sharing the app

Users exist as identity (accounts, sessions, devices, push targets belong
to a user), but the data is not multi-tenant, and should not become so
inside one instance. The agent's tools run as the owner's Unix user: in a
shared instance, another user's chats could read the notes, `notifications.db`
and `.env`, and even edit the server code that `vite dev` reloads. A `user_id`
on every table would not change that; real separation needs each user's
tools sandboxed as another Unix user, plus a box per user (AGENTS.md,
skills, sessions, workspace, apps, notes, settings, pushes).

Share by running a second instance instead:

- a systemd service as its own Unix user (use mode 0700 on each home),
  with its own `KEMIRI_ASSISTANT_AGENT_DIR`, `DATABASE_URL` and notes vault;
- a production build (`node server.mjs`) its agent cannot write;
- its own route, e.g. `kemiri-assistant-<name>.home.example.com`, using the same LLMs,
  GLiNER and ASR on localhost.

Almost no app code, and the OS keeps the two apart. On an iPhone it is the
web app only: web push works in an installed PWA; iOS has no notification
listener. Shared data (a shopping list for both) can later be a small
shared app both instances call with a scoped token.

## Left

- **Passkeys**, later.
- **The rate limit's memory store** is per process; running more than one
  server process needs a shared store (`storage: 'database'` and a table).
- **A web 401** (session expired in an open tab) shows as a failed call; a
  reload lands on `/pair`. If that becomes common, route 401s to the pairing
  page in the client.
