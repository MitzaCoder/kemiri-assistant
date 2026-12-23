# cfr — Romanian CFR train CLI

Go CLI (standard library only) over the reverse-engineered endpoints of
[mersultrenurilor.infofer.ro](https://mersultrenurilor.infofer.ro), plus the
cfr.ro station webcams. The protocol documentation (`research/API.md`) lives
in the original `mersul-trenurilor-project` on the MacBook.

## Build & run

```bash
scripts/cfr --help        # builds on first use, then runs
go test ./...             # unit tests (synthetic fixtures, no network)
```

Requires only Go ≥ 1.24 (`pkgs.go` / `brew install go`). `scripts/cfr` builds a
static binary (`CGO_ENABLED=0`) for the current OS/CPU into `bin/<OS>-<CPU>/`
(gitignored) and rebuilds it when the sources change. Never commit the binary:
it is platform-specific.

Layout: `main.go` (arguments, options, exit codes), `http.go` (requests and the
ConfirmationKey dance), `text.go` (HTML/entity/regex helpers, slugs),
`routes.go`, `train.go` (train + live), `board.go` (board + live-map),
`webcam.go`, `reference.go` (stations, trains, nearby, network, pdf).

## Commands

| Command | What it does |
|---|---|
| `cfr stations [pattern]` | The 1719 stations embedded in the site (name, importance); pattern is diacritic-insensitive |
| `cfr trains [pattern]` | The 1976 train numbers embedded in the site |
| `cfr routes FROM TO [DATE]` | Timetable search; stops, km, platforms, delays, operators; `--fares` quotes prices; time filters (`--after/--before/--after-arr/--before-arr`) are applied locally; `--summary` drops per-stop details |
| `cfr train NUM [DATE]` | Full train timetable (all branches for split trains, live delay per branch) |
| `cfr live NUM [DATE]` | Live status: delay minutes, position between stations, CFR report time |
| `cfr live-map` | Estimated positions of all running trains (~140, refreshed server-side every 30s) |
| `cfr board STATION [DATE]` | Station departures + arrivals with live delay badges and platforms |
| `cfr webcam [STATION] [-o FILE]` | cfr.ro webcam photo of the *physical* station board (arrivals + departures); no station lists the 7 equipped stations |
| `cfr nearby LAT LNG` | Nearest stations to a coordinate |
| `cfr network -o FILE` | Railway network GeoJSON (9266 features) |
| `cfr pdf FROM TO [DATE] -o FILE` | Official PDF export of a route search |

Dates are `dd.MM.yyyy` in Romanian time (site serves today..+29d). Train
numbers keep leading zeros (`"0079"`). Station names accept diacritics
(auto-slugified).

`cfr webcam` (București Nord, Brașov, Cluj-Napoca, Timișoara Nord, Constanța,
Craiova, Iași) downloads the JPEG published at
`cfr.ro/gari/camereweb/index.php?statie=…` — a ~1-minute-old photo of the boards
in the station — and prints its path (default: temp dir). The rows themselves
live only in the pixels, so read the image visually.

Output is compact JSON by default; `--brief` prints a few lines of text instead
(routes, board, train, live), `--pretty` indents the JSON, `--raw` dumps the raw
HTML fragment (debugging). Exit codes: 0 ok, 1 usage, 2 remote/blocked
(ReCaptchaFailed, HTTP errors), 3 no data/parse error.

## Notes

- No auth, cookies or tokens needed: each search does a 2-request dance
  (GET results-holder page → extract `ConfirmationKey` → POST search).
- The site ignores time-selection params and always returns the full day for
  `routes`; the CLI filters `--after/--before` windows locally, so combine both
  bounds freely. With `--fares`, prices are only quoted for itineraries inside
  the window (one request each), so narrow the window first.
- Stop names in `routes` are matched per train: each train's stops are its
  origin, the intermediates listed in its details part, and its terminus (the
  next train's origin), so a transfer station appears once per train.
  `stationId` is 0 for some trains (e.g. some regional operators) — upstream data.
- Live data availability: only for trains currently running; delay flags
  distinguish measured (`isReal`) vs estimated.
- Positions on the live map are theoretical (schedule + delay interpolation),
  not GPS.
