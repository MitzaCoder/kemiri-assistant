---
name: vremea
description: Accurate Romanian weather from the official ANM (National Meteorological Administration) API — current conditions, multi-day city forecasts, and official color-coded weather alerts (galben/portocaliu/roșu) plus nowcasting, with free Open-Meteo fallback for any other locality and optional EUMETNET MeteoAlarm cross-check. No API keys required. Use when the user asks about weather, forecasts, temperatures, rain/snow, or weather warnings/alerts for Romania or any Romanian city/town.
---

# Vremea — Romanian Weather (official ANM)

## How to run it — read this first

The CLI is `scripts/vremea` **inside this skill's directory** (the directory
containing this `SKILL.md`). Your shell does not start there, and `cd` does not
carry over between commands, so a bare `./scripts/vremea` fails with "No such
file or directory". Always `cd` in the same command:

```bash
cd <skill dir> && scripts/vremea comfort sinaia
```

`<skill dir>` is this file's path without `/SKILL.md`. Every command below
runs this way.

Data sources (all free, no API keys):
- **ANM (authoritative)** — `https://www.meteoromania.ro/wp-json/meteoapi/v2`
  (`prognoza-orase`, `starea-vremii`, `avertizari-generale`, `avertizari-nowcasting`)
- **Open-Meteo** — fallback for any other locality + geocoding
- **MeteoAlarm (EUMETNET)** — optional European warnings cross-check (Atom feed RO)

## Setup

The CLI is written in Go (standard library only). The wrapper builds a static
binary for the current OS/CPU into `bin/` (gitignored) on first use and after
source changes; Go must be on the PATH (`pkgs.go` / `brew install go`).

```bash
scripts/vremea check        # verify every data source is reachable
```

## Usage

| User asks… | Run |
|---|---|
| "Cum e vremea (aici)?" / "weather here" | `scripts/vremea overview` (the user's GPS) |
| "Plouă unde sunt acum?" | `scripts/vremea now aici` |
| "Cum e vremea în Cluj?" / "weather in Cluj" | `scripts/vremea overview cluj-napoca` |
| "Vremea azi/în weekend în Timișoara" | `scripts/vremea forecast timisoara --days 5` |
| "Ce temperatură e acum în București?" | `scripts/vremea now bucuresti` |
| "Vremea pe ore / ora cu oră în Sinaia" | `scripts/vremea hourly sinaia` |
| "Vremea în Sinaia până mâine seară, pe ore" | `scripts/vremea hourly sinaia --hours 36` |
| "Cum e sus pe munte la Sinaia?" | `scripts/vremea now "sinaia munte"` |
| "Pe ore la Cota 2000" | `scripts/vremea hourly "sinaia cota 2000"` |
| "Cât de puternic e soarele / indicele UV în Sinaia?" | `scripts/vremea uv sinaia` |
| "Temperatura resimțită (umbră/la soare), confort termic?" | `scripts/vremea comfort sinaia` |
| "Sunt avertizări meteo în România?" | `scripts/vremea alerts` |
| "Alerte de vreme severă? (cross-check Europa)" | `scripts/vremea alerts --meteoalarm` |
| "Câte zile de prognoză există pentru Iași?" | `scripts/vremea forecast iasi --days 10` |
| "Listează orașele/stațiile disponibile" | `scripts/vremea cities [cuvânt]` |
| Structurat pentru prelucrare | add `--json` to any command |

Options: `--hours N` (hourly; default 24, max 168),
`--days N` (default 5; overview 3; ANM max 10, Open-Meteo max 16),
`--meteoalarm`, `--json`, `--help`.
Without a place, or with `aici`/`here`, the place is the user's device: the
Kemiri Assistant apps send its GPS position with each message and the CLI reads it
(up to 3 h old; older, `aici` fails and you ask the user). It uses the
town's name for ANM's stations and forecasts and the exact point for
Open-Meteo, and the output names the place with "(GPS)". Coordinates also
work: `now "45.35,25.55"`. With no position, the default is `VREMEA_CITY`
or `Bucuresti`. City matching ignores diacritics and case ("timisoara" →
Timișoara).

## Town or mountain

A place name means the locality itself: `sinaia` is the town (~818 m), never
the ANM station "SINAIA 1500". Words like "oraș"/"town" are ignored. Only when
the user asks for the mountain, add "munte" or an altitude to the place:
`"sinaia munte"` (the 1500 m station), `"sinaia 1500"`, `"sinaia cota 2000"`
(model data at that altitude). Every output header shows the altitude its
numbers are for; tell the user.

## Behavior notes

- **Forecasts**: ANM official for 10 major cities (Arad, Botosani, Bucuresti,
  Cluj-Napoca, Constanta, Craiova, Iasi, Rm. Valcea, Sibiu, Sulina); any other
  Romanian locality falls back to Open-Meteo (1–11 km resolution) and the output
  says "Sursă: Open-Meteo" — mention this nuance to the user when relevant.
- **Current conditions**: matched automatically against ~161 ANM weather
  stations; when several stations match (e.g. București), the tool picks one and
  lists the alternatives. Mountain stations named after a town ("SINAIA 1500",
  "HOREZU 1550") are used only for mountain queries; otherwise the town gets
  Open-Meteo model data at its own elevation.
- **Hourly**: `hourly` starts at the current hour. It is Open-Meteo model data
  (ANM publishes no hourly forecast): temperature, feels-like, sky,
  precipitation chance and amount, wind.
- **UV & comfort (new)**: `uv <city>` = current UV index + today's max + WHO
  category + protection advice (Open-Meteo model; UV rises ~10–12%/1000 m and
  with snow/water reflection). `comfort <city>` = air T, humidity, wind,
  apparent/feels-like temperature in shade, current solar radiation (W/m²), and
  a heuristic "la soare" estimate (~0.02 °C per W/m² direct radiation, wind-
  attenuated — not an official index; mention this nuance when quoting it).
- **Alerts (the bonus)**: official ANM warnings with color codes
  🟡 galben / 🟠 portocaliu / 🔴 roșu, including affected zones, phenomena and
  validity window, plus nowcasting ("✓ Nu există avertizări nowcasting active."
  = no immediate severe weather). For push-style notifications, poll
  `scripts/vremea alerts --json` on a schedule (e.g. every 15–30 min) or subscribe to
  MeteoAlarm's PubSubHubbub hub for the RO Atom feed.

## Troubleshooting

- `⚠️ ... indisponibil — folosesc Open-Meteo` — an ANM endpoint failed;
  the tool self-heals and reports `source` accordingly.
- `vremea: Go is required…` — install Go; nothing else is needed at runtime.
- HTTP errors / `geocoding nu a găsit locația` — check connectivity with
  `scripts/vremea check`; make sure the locality name is spelled reasonably.
- Exit code 0 = success; 1 = error (message on stderr).