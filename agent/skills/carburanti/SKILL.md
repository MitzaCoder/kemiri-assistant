---
name: carburanti
description: Cheapest fuel in Romania near the user (from their phone's or browser's GPS) or along a driving route, from the official Monitorul Prețurilor (Consiliul Concurenței) prices of Petrom, OMV, MOL, Lukoil, Rompetrol, SOCAR and Gazprom. Handles the fuel type — benzină 95, premium 98/99/100+/102, motorină, motorină premium, GPL — and brands. Use when the user asks where to refuel, the cheapest petrol/diesel/LPG around them or on the way somewhere, or fuel prices at stations.
---

# Carburanți — cel mai ieftin plin, în jur sau pe traseu

## How to run it — read this first

The CLI is `scripts/carburanti` **inside this skill's directory** (the
directory containing this `SKILL.md`). `cd` does not carry over between
commands, so always `cd` in the same command:

```bash
cd <skill dir> && scripts/carburanti near --fuel diesel
```

## Where the user is: do not ask, the app sends GPS

The Kemiri Assistant apps send the device's GPS position with each message, and the CLI
reads it by itself. **Do not ask the user where they are and do not pass
coordinates**: run `near` or `route <destination>` without a place. Only if
the CLI answers that it has no GPS position (or that it is too old), ask
where they are and pass the place they name.

A place the user names ("lângă Sinaia", "în Plaiul Nou") goes as the argument of
`near`; the start of a trip that is not "from here" goes in `--from`.

## Usage

| User asks… | Run |
|---|---|
| "Unde e cea mai ieftină benzină pe aici?" | `scripts/carburanti near` |
| "Cheapest diesel near me" | `scripts/carburanti near --fuel diesel` |
| "Benzină 100 cât mai ieftină, în 10 km" | `scripts/carburanti near --fuel 100+ --radius 10` |
| "GPL lângă Sinaia" | `scripts/carburanti near Sinaia --fuel gpl` |
| "Motorină premium la OMV sau Petrom?" | `scripts/carburanti near --fuel "motorină premium" --brand omv,petrom` |
| "Unde alimentez ieftin până la Brașov?" | `scripts/carburanti route Brașov` |
| "Pe drum spre Constanța, diesel, mai am 80 km autonomie" | `scripts/carburanti route Constanța --fuel diesel --max-km 80` |
| "De la Cluj la Sibiu prin Alba Iulia, 98" | `scripts/carburanti route Sibiu --from Cluj-Napoca --via "Alba Iulia" --fuel 98` |
| "Ai poziția mea?" | `scripts/carburanti gps` |

`--fuel` takes the user's words: `95`/`benzină` (default), `98`, `99`, `100`,
`100+`, `102`, `benzină premium`, `motorină`/`diesel`, `motorină premium`,
`gpl`. A number is a minimum: `98` also takes 99 and 100. Options: `--limit N`
(stations listed, default 5), `--radius KM` (near; default 5, widened to 10
and 20 when fewer than 3 stations), `--corridor KM` (route; how far off the
road, default 1.5), `--all-directions` (near, while driving), `--json`.

## Reading the answer

- The list is cheapest first. On a route, "la km 58" is the distance along the
  route from the user; "0,4 km de drum" is how far off the road the station
  is. Near, the distance is a straight line with a compass direction.
- While the user drives (the GPS says so), `near` keeps to the stations ahead
  and says how many behind it left out.
- Many stations of one network share a price; when the cheapest ones tie,
  name the closest or the one right by the road.
- On motorways a station may be on the other carriageway; say so if the
  cheapest is on an "A" road.
- Prices are what the networks reported (the time is shown), not a
  guarantee at the pump. There are no independent or hypermarket stations
  (Carrefour, Auchan, …) in this data: mention it if the user asks about them.

## Setup

Go on the PATH; the wrapper builds a static binary on first use. No keys.
`scripts/carburanti check` tests every source. See README.md for the cache
and for plugging in another routing provider.
