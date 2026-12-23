---
name: cfr-trains
description: >
  Romanian train information via the `cfr` CLI (mersultrenurilor.infofer.ro, official CFR
  timetable data, plus cfr.ro station webcams). Use when the user asks about Romanian trains:
  routes/timetables between stations, train delays and live positions, station departure/arrival
  boards (including photos of the physical boards in the station), fares, nearest station to a
  location, or railway network data. Not for buying tickets (external sites only).
---

# Romanian CFR trains (cfr CLI)

`cfr` queries the official CFR timetable site (mersultrenurilor.infofer.ro) and outputs JSON.
**To answer a person, add `--brief`** (routes, board, train, live): a few lines of text
instead of JSON that can run to 75 KB. Use JSON only when you filter it (`| jq`).

**Invocation:** `scripts/cfr <command> …`, resolved against this skill directory (the one
containing this file). It is a wrapper that builds the Go CLI for the current machine on
first use (Go must be on the PATH) and then runs it. Below, `cfr` is short for `scripts/cfr`.
Source and build notes: `README.md` next to this file.

## Quick reference

```bash
scripts/cfr stations [pattern]              # all 1719 stations {name, important}
scripts/cfr trains [pattern]                # all ~1976 running numbers
scripts/cfr routes "București Nord" "Brașov" 29.08.2026 --brief [--direct] [--after HH:MM] [--before HH:MM] [--fares]
scripts/cfr train 16531 29.08.2026 --brief  # full timetable, all branches, per-stop km/platform/delays
scripts/cfr live 12079 --brief              # live delay + position of a running train
scripts/cfr live-map                        # estimated positions of ALL running trains
scripts/cfr board "București Nord" --brief  # next departures+arrivals with live delay badges
scripts/cfr webcam "București Nord"         # photo of the PHYSICAL station board (cfr.ro) → JPEG path
scripts/cfr nearby 44.446 26.098            # nearest stations to coordinates
scripts/cfr network -o network.json         # railway network GeoJSON
scripts/cfr pdf "Cluj Napoca" "Brașov" -o rute.pdf
```

Add `--pretty` for readable output, `--raw` to dump the raw HTML (debugging),
`--lang en-GB` for English station names.

## Commands in detail

### `routes FROM TO [DATE]` — plan a journey
DATE is `dd.MM.yyyy`, default today; the site only serves **today..+29 days**.
Filters: `--direct` (no transfers), `--after/--before HH:MM` (depart after/before),
`--after-arr/--before-arr HH:MM` (arrive after/before), `--order dep|arr|dur|dist`,
`--change STATION` (forced transfer), `--min-transfer MIN`.

**Time windows are enforced by the CLI locally**: the site always returns the
*whole day* (its `TimeSelectionId/MinutesInDay` params are ignored server-side),
so `--after` + `--before` combine correctly and the result is exact. For
"leave 8–9 / be back 18–19" questions set both bounds and add `--summary` to
drop the per-stop `stops[]` — ~90% smaller output, which is all you need when
comparing options. Omit `--summary` only when you really want per-stop km,
platforms and delays.
Output per itinerary: departure/arrival times+stations, duration, `direct` flag,
`trains[]` (rank IR/IC/IRN/R/R-E, number, branchCode, operator, live-query fields),
`stops[]` (station names + ids, ISO times, km, platform, delays when live).
`--fares` adds price quotes (default adult 2nd class; `--fare WholeTicket|ScholarTicket|
StudentTicket|ChildTicket|PensionerTicket|TrenPlusCardTicket`, `--service 6` for 1st class;
total in RON).
Fares cost one request per itinerary and are only quoted for itineraries inside the time
window, so narrow the window before adding `--fares` (the site rate-limits).
With transfers, the change station appears twice in `stops[]` (arrival of one train,
departure of the next — distinguish them by `trainNumber`).

### `train NUM [DATE]` — one train's full schedule
Train numbers keep leading zeros (`"0079"`). Returns all **branches** (split trains have
several, e.g. cars to two destinations) with per-stop: arrival/departure times, per-stop
delay (+`delayIsReal` semantics), km, platform, dwell, and notes (detachments, number changes).
`running: false` means the train doesn't run that date.

### `live NUM [DATE]` — is my train late?
Only meaningful for trains **currently running**. Returns `delayMin`, `reportTime` (CFR
report timestamp), `betweenStations`/`passingStation` when applicable, or `live: false`
("no circulation data" — train not yet departed / already arrived).

### `live-map` — all trains right now
~140 running trains with estimated positions (lat/lng, bearing), delay and report time.
Positions are **theoretical** (schedule+delay interpolation from CFR reports), not GPS.
Server refreshes every 30s.

### `board STATION [DATE]` — station departures/arrivals
Like an airport board: per train time, destination/origin, rank+number, operator,
status ("on time" or `delayMin`), platform, direction, dwell. On today's board, rows with
`hidden: true` have already left/arrived (time plus delay is past). `--brief` lists the
next 12 of each.

### `webcam [STATION] [-o FILE]` — the boards mounted in the station itself
Downloads the still image published on `cfr.ro/gari/camereweb/`, i.e. a webcam photo
of the **physical panels in the station** (arrivals | departures), refreshed ~1/min.
Returns JSON with `imagePath`, `width/height`, `imageRequestedAt` (snapshot time) and a
`layout` hint — **the rows exist only as pixels**: read the JPEG with the `read` tool and
transcribe it. With no station argument it lists the only 7 equipped stations
(București Nord, Brașov, Cluj-Napoca, Timișoara Nord, Constanța, Craiova, Iași); any
other station → exit 3. Same underlying live data as `board`, but as displayed in the
hall: București Nord/Brașov/Constanța/Craiova show the digital board with `+N` delays,
INT/LIN columns; Cluj-Napoca is a photo of the mechanical departures board (no delays);
Timișoara Nord and Iași are screen/panel captures without delays.

When to use which:

| question | use |
|---|---|
| machine-readable rows, filtering, platforms, directions | `cfr board` (whole day, live badges) |
| "what does the board in the hall show right now?" | `cfr webcam` + vision (rolling ~8–10 rows/direction) |
| the delay/platform **as the station displays it** | `cfr webcam` |
| a delay `cfr live` doesn't have yet | `cfr webcam` — the station display reports some delays earlier than the mersultrenurilor feed (observed: `cfr live 9211` → `live:false` "no circulation data" while the Gara de Nord board showed `+15`) |

Caveats: it is a photograph of the panels — the bottom rows or a partially refreshed
panel can be cut off, and the `+N` delays come from the station's own display system, so
they can differ by a few minutes from (or contradict) `cfr board`'s `delayMin` badge.
Treat it as "what a traveller standing in the hall sees", not as ground truth, and say
which source you are quoting.

### `nearby LAT LNG` — reverse geocode
Nearest stations with distance in km. Useful to turn "closest station to X" questions
into `routes` queries.

## Domain notes for answering users

- Times are local Europe/Bucharest, 24h. Durations like "9 ore 24 min" = 9h24m.
- Delays: integer minutes; per-stop flags distinguish measured vs estimated.
- `branchCode` = origin+destination internal station ids concatenated; needed only
  if you want to pin a specific branch of a split train.
- **Tickets cannot be bought** through this API — purchase is external:
  `https://bilete.cfrcalatori.ro/ro-RO/Itineraries/?DepartureStationName=…&ArrivalStationName=…&DepartureDate=…`
  (deep-linkable with slugified station names, dd.MM.yyyy date). Say this when asked to buy.
- Operators: CFR Călători, Interregional Călători, Regio Călători, Transferoviar,
  Astra Trans Carpatic, Softrans, Ferotrafic TFI.

## Error handling

- Exit 2 + "ReCaptchaFailed" / "ServiceTemporarilyUnavailable" → the site rate-limited us;
  wait and retry, don't hammer it. Cache results when a user asks several questions
  about the same search.
- Exit 3 "no ConfirmationKey" → unknown station/train name; check spelling with
  `cfr stations pattern` first, or offer alternatives.
- Exit 3 on `webcam` → the station has no camera (only 7 do; the list is in the error
  message) or cfr.ro changed the page. Exit 2 there means cfr.ro hiccupped (it returns
  HTTP 500 intermittently; the CLI retries 3× before failing).
- Diacritics in station names are fine; the CLI slugifies automatically.

## Typical flows

- "When's the next train from Cluj to Brașov?" → `cfr routes "Cluj Napoca" "Brașov" --direct --after <now> --brief` (compute today's date yourself, dd.MM.yyyy)
- "What options leave 8–9 / arrive back 18–19?" → `cfr routes A B DATE --after 08:00 --before 09:00 --brief`, or `--after-arr 17:45 --before-arr 19:30` for the return leg (windows are applied locally; the site serves the full day)
- "Is my train late?" → `cfr live <number> --brief`; if it has no circulation data, try `cfr train <number> --brief` for the schedule
- "What does the board in the station show?" / "what's displayed at Gara de Nord right now?" →
  `cfr webcam "București Nord"`, then read the returned `imagePath` and transcribe the rows
  (arrivals left, departures right); use `cfr board` instead when you need machine-readable
  delay/platform fields
- "How do I get to X?" → `cfr nearby <lat> <lng>` (or geocode the place yourself first), then `cfr routes`
- "What does the X→Y trip cost?" → `cfr routes ... --fares`; mention prices are point-in-time quotes
- "Where is train X now?" → `cfr live-map` filtered client-side by number, or `cfr live X`
