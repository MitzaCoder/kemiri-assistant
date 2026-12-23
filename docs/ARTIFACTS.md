# Artifacts

A chat can build interactive pages to keep and edit, such as a trip plan.

## What was decided

- **the assistant writes Svelte 5**, with all the freedom it has as a coding
  agent. A small kit speeds it up (theme, layout, cards, filters, a day
  plan, a map, …): ready-made pieces it may use, copy and change, not a
  framework that boxes it in. No JSON spec.
- **The page saves what the user does on it** (favourites, comments,
  ticks, last filters, items moved between days), and the assistant reads and
  changes the same state.
- **The page can ask the assistant**: a button puts a message in the composer of
  the artifact's chat; the user sends it. A page never prompts the assistant by
  itself.
- **An artifact stands on its own**: a list in the sidebar, any chat can
  work on one, and while one is open it sits next to the chat (laptop) or
  a tap away (phone), reloading as the assistant edits it. Every build is a
  version the user can go back to.
- **Live data from a few domains the user approves** (weather, transit,
  flights, traffic), through the server.
- **Refresh**: an artifact can refresh itself on a schedule by a script,
  an agent run, or a script then an agent run.
- **Offline**: at least read-only on the phone and the laptop's browser.
- **Export** to a single HTML file in v1; sharing with others later.
- **Web and Android show the same page**: Android in a WebView, no native
  screens for an artifact's content.

## Threat model

The assistant often builds right after reading web pages, so a page's code and
data may be written under prompt injection. What keeps that harmless:

- **The page runs sandboxed**: an iframe with `sandbox="allow-scripts
allow-forms"` (opaque origin; `allow-forms` only so `onsubmit` handlers
  fire, CSP `form-action 'none'` stops real submits), served with a CSP
  header that also carries `sandbox` (so the URL opened directly is still
  sandboxed) and, in the HTML, `connect-src 'none'`. It reaches nothing
  itself: everything goes through the bridge (below). The app's own CSP
  (`frame-src 'self' blob:`) stops the frame navigating elsewhere; Android
  vetoes every navigation and request outside its local origin.
- **Outside hosts only after the user approves them**, per artifact; the
  server makes the request (`fetch` over the bridge). Links open through
  the bridge too, after a confirmation that shows the URL unless the user
  chose "always" for that host on that artifact.
- **The build reads only the artifact's sources, the kit and the allowed
  packages**: no import, `?raw`/`?url`/`?inline`, CSS `@import`/`@plugin`/
  `@config`/`@source` or symlink reaches anything else, and no config file
  in the artifact's folder is ever loaded (vite, postcss, tailwind,
  tsconfig, `.env`). The build runs no code from the artifact.
- **Writing an artifact's page is contained**: `write`/`edit` under
  `agent/artifacts/<id>/` (real path), except `scripts/` and `.git/`, run
  without asking in an untrusted chat, like `artifact_create` and
  `artifact_check`. Scripts are code that runs on the server: writing
  them goes through the command checks as any other write.
- **Nothing runs on a schedule until the user approves exactly that**:
  the schedule, the script's content (hash) and the prompt. A change
  needs a new approval. Without this, a tainted chat could write a prompt
  that later runs in a clean one.
- **Reading an artifact's `data/` or `state/` makes a chat untrusted**
  (source `artifact`): data is often scraped, and a page written under
  injection could have stored anything in its state.

## The artifact on disk

`agent/artifacts/<id>/` (gitignored in the repo; `<id>` is `[a-z0-9-]`,
1–48 characters):

```
artifact.json   manifest, written by the assistant
App.svelte      the root component; other .svelte/.ts/.js/.css files are imported relatively
public/         files the page shows (images, PDFs), at ./public/<path>
data/           <name>.json the page reads; written by the assistant or a refresh script
scripts/        refresh scripts (code that runs on the server)
state/          <key>.json, what the user did on the page (server-owned, out of versions)
.git/           versions (server-owned)
```

`artifact.json`:

```json
{
  "title": "Prague, 3–5 May",
  "description": "Days, places, food, transport, budget",
  "icon": "plane",
  "connect": ["api.open-meteo.com"],
  "refresh": {
    "schedule": "0 7 * * *",
    "script": "scripts/refresh.py",
    "prompt": "…"
  },
  "offline": true
}
```

`icon` is a Lucide name; `connect` the hosts the page asks to reach (the
user approves each); `refresh` optional, `script` and `prompt` each
optional (at least one), the script runs first and its output goes into
the prompt; `offline` defaults to true.

Server-owned, outside the folder (`agent/apps/artifacts/`): the SQLite
file (approvals, runtime errors, which chats worked on which artifact,
refresh runs), builds, the proxy's cache, map tiles, and `secrets.json`,
which the user fills: `{ "<host>": { "headers": {…}, "query": {…} } }`,
added by the proxy to requests to an approved host; neither the page nor
the model sees them.

## The build

A change in the folder (not `data/`, `state/`, `.git/`) rebuilds it,
debounced, in a child process with a timeout and one at a time: Vite with
the Svelte and Tailwind plugins, a generated entry that mounts `App.svelte`
with the runtime, aliases `$assistant` (the runtime) and `$kit` (the
components), and one self-contained `index.html` out (JS and CSS inlined,
CSP in a meta tag). The worker is resolved from the app root and run by Node
24 (which strips the TS); it never joins the server's module graph, so a
build cannot break or hang the dev server. The artifacts root is created at
start, the watcher follows it, and a startup pass (and a slow sweep) builds
every artifact with no build, whose sources changed since its last build, or
whose last build used an older runtime, kit or build pipeline, one at a time —
so one copied in while the server was down, or a root that did not exist yet, is
caught up, and a runtime or kit fix reaches existing pages. A good build is
committed to the folder's git (sources, manifest,
data; not state) and announced to open pages, which reload. Errors carry
file, line and column, for `artifact_check` and the viewer.

Export builds the same page with its data, state and `public/` files
inlined and a standalone runtime (state in `localStorage`, no `fetch` or
`ask`, links open directly).

## The bridge (page ↔ host)

The host is the web app (`ArtifactFrame`) or Android (WebView). After the
page loads, the host posts `{ "kemiri-assistant": "init", "version": 1, "artifact":
{ "id", "title" }, "theme": { "mode": "light" | "dark" }, "online": bool,
"readOnly": bool }` to the page's window with a `MessagePort`
(web: `iframe.contentWindow.postMessage(msg, '*', [port])`; Android:
`WebView.postWebMessage` with a port from `createWebMessageChannel`). A
host may re-init; the runtime then uses the new port. Android's
`MessagePort` carries only strings, so its init adds `"transport":
"string"` and both sides then send JSON text; the web sends objects. On a
phone the page sits under the app's navigation drawer; while the viewer
shows, the drawer's swipe-to-open is off (its menu button still opens it)
and a swipe still closes it, because a WebView's own scroll also reaches
the drawer's drag through Compose's `AndroidView` interop.

On the port, JSON: requests `{ "id": n, "method", "params" }`, replies
`{ "id": n, "result" }` or `{ "id": n, "error": { "code", "message" } }`,
events `{ "event", "data" }`.

| method         | params                              | result                                                                                  |
| -------------- | ----------------------------------- | --------------------------------------------------------------------------------------- |
| `data.get`     | `{ name }`                          | `{ value, version }` (`data/<name>.json`)                                               |
| `state.getAll` | `{}`                                | `{ values: { [key]: value }, version }`                                                 |
| `state.set`    | `{ key, value }` (`null` deletes)   | `{ version }`; error `read-only` offline                                                |
| `fetch`        | `{ url, method?, headers?, body? }` | `{ status, headers, body, at, cached }`; errors `not-approved` (with `host`), `offline` |
| `ask`          | `{ text }`                          | `{}`: the composer of the artifact's chat gets the text                                 |
| `open`         | `{ url }`                           | `{}`: opens the link, after a confirmation unless allowed                               |
| `error`        | `{ message, stack? }`               | `{}`: a runtime error, kept for `artifact_check`                                        |

Events from the host: `data.changed { name }`, `state.changed { key,
value }`, `theme { mode }`, `online { online, readOnly }`. A new build
reloads the frame instead. Hosts keep the last response of each `fetch`
on the device and return it (`cached: true`) when offline or when the
upstream fails.

Keys and names are `[A-Za-z0-9._-]`, up to 64.

## The HTTP API (`/api/apps/artifacts`)

```ts
interface ArtifactSummary {
  id: string;
  title: string;
  description: string;
  icon: string | null;
  updatedAt: number; // ms
  build: { id: string; ok: boolean; at: number } | null;
  pending: { connect: string[]; refresh: boolean }; // awaiting the user's approval
  offline: boolean;
}
interface ArtifactDetail extends ArtifactSummary {
  connect: { host: string; approved: boolean }[];
  links: string[]; // hosts links open to without asking
  refresh: {
    schedule: string;
    script: string | null;
    prompt: string | null;
    approved: boolean;
    lastRun: { at: number; ok: boolean; summary: string } | null;
    scriptSource: string | null;
    scriptTruncated: boolean;
  } | null;
  errors: {
    file: string | null;
    line: number | null;
    column: number | null;
    message: string;
  }[];
  runtimeErrors: { at: number; message: string; stack: string | null }[];
  chats: { id: string; title: string; updatedAt: number }[]; // newest first
}
```

| route                               |                                                                                                                                  |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `GET /`                             | `{ artifacts: ArtifactSummary[] }`                                                                                               |
| `GET /<id>`                         | `{ artifact: ArtifactDetail }`                                                                                                   |
| `DELETE /<id>`                      | moves the folder to `agent/apps/artifacts/trash/`                                                                                |
| `GET /<id>/frame/`                  | the built page (sandboxing CSP header, `frame-ancestors 'self'`); a page that says what failed if it does not build              |
| `GET /<id>/frame/public/<path>`     | a file from `public/`                                                                                                            |
| `GET /<id>/data/<name>`             | the JSON, with its version as `ETag`                                                                                             |
| `GET /<id>/state`                   | `{ values, version }`                                                                                                            |
| `PUT /<id>/state/<key>`             | `{ value }` → `{ version }`; header `X-Kemiri-Assistant-Client` names the device                                                           |
| `POST /<id>/fetch`                  | `{ url, method?, headers?, body? }` → as the bridge's `fetch`; 403 `{ error: "not-approved", host }`                             |
| `GET /<id>/image?url=<https url>`   | an approved remote image for the frame's `<img>`, by its bytes (PNG, JPEG, WebP, GIF, AVIF), ≤ 10 MB, cached, long cache headers |
| `GET /<id>/events`                  | SSE: `build { id, ok }`, `data { name }`, `state { key, value, version, by }`, `manifest {}`                                     |
| `POST /<id>/errors`                 | `{ message, stack?, buildId? }` → 204; kept for `artifact_check`                                                                 |
| `POST /<id>/approvals`              | `{ connect?: { host, approved }[], refresh?: boolean, link?: string }` → `{ artifact: ArtifactDetail }`                          |
| `GET /<id>/versions`                | `{ versions: { id, at, message }[] }`                                                                                            |
| `POST /<id>/versions/<vid>/restore` | restores sources, manifest and data (not state) as a new version                                                                 |
| `POST /<id>/refresh`                | runs the approved refresh now                                                                                                    |
| `GET /<id>/export`                  | the single HTML file, as a download                                                                                              |
| `GET /tiles/<z>/<x>/<y>.png`        | OpenStreetMap tiles, cached, the app's own User-Agent                                                                            |

The proxy: https only, GET and POST, approved hosts (exact), no
redirect to another host, no private or loopback addresses, no cookies,
15 s, 5 MB. The image route is the same for an `<img>`: GET only, a host
approved in `connect`, an image by its bytes rather than its header, 10 MB,
cached on disk and served with long cache headers. The runtime's
`image(url)` helper returns the root-relative URL of the image route.

`refresh.scriptSource` is the script's text, for the approval dialog, cut
to 20 KB with `scriptTruncated` true when it was longer — the script's
content is what the approval covers, so the user must be able to read it.
A `state` event also comes when the assistant edits `state/<key>.json` with its
tools ("tick the hotel"): the new value and version, with no `by`. The
server's own `PUT /<id>/state/<key>` announces itself once, not twice. A
host drops the `state` events of its own writes (`by` equal to its client
id: a per-tab id on the web, the device id on Android), and the runtime
ignores one for a key it is still writing or whose value it already has —
so an echo cannot undo what the user just did or re-derive the page for
nothing.

### The offline dataset

`GET /api/sync/artifacts` gives `{ artifacts: ArtifactOfflineSummary[] }`, one
entry per artifact: the `ArtifactSummary` above plus what a device keeps so
it can show an artifact it has not opened yet.

```ts
interface ArtifactOfflineSummary extends ArtifactSummary {
  data: { name: string; version: string }[]; // data/<name>.json, by version
  stateVersion: string; // the whole state map's version
  public: { path: string; version: string }[]; // public/<path>, by version
}
```

The page itself can be large. A device fetches it by `build.id` from `GET /<id>/frame/`, each data
file from `GET /<id>/data/<name>` when its version differs, each public file
from `GET /<id>/frame/public/<path>`, and the state from `GET /<id>/state`
when `stateVersion` differs. `build.id`, a data file's version and a public
file's version all change when their content does, so an unchanged file is
not fetched again.

## In chats

- Tools (the app's extension): `artifact_create { id, title, description?,
icon? }` scaffolds the folder and builds it; `artifact_check { id }`
  builds now, renders the page headlessly for a couple of seconds in the
  system Chromium (a fake host answers the bridge from the folder, `fetch`
  is offline) and returns the build errors, what the render reported, the
  current build's runtime errors and what awaits approval; both contained
  and both make a card. A page that crashes is found here, not only when
  the user opens it; without Chromium the render is skipped. Every path a
  tool shows the model is absolute (`<agentDir>/artifacts/<id>/`): pi's tools
  run in `<agentDir>/workspace`, so a relative `agent/artifacts/…` would land
  there instead, and `artifact_check` says so when it finds such stray files
  or a nested `<id>/<id>` folder.
  `artifact_list` is read-only. `artifact_refresh { id }` runs the
  approved refresh (asks in an untrusted chat).
- The card: `{ "type": "artifact", "id", "title", "description"?,
"icon"?, "build": { "id", "ok" }, "errors": n }`. Opening it opens the
  page next to the chat. The app's `onCards` records which chats worked
  on which artifact.
- `ask` from a page opens the artifact's chat (the one it sits next to,
  else the most recent that worked on it, else a new one) with the
  composer holding `About the artifact "<title>" (id "<id>"; artifact_check
or artifact_list gives its folder): <text>`.
- The `artifacts` skill (`agent/skills/artifacts/`) teaches the assistant the
  folder, the runtime, the kit and the method (the playbook's rules that
  still hold: data apart from the page, provenance on every row, opinions
  apart from facts, the reason next to a number, mobile first).
