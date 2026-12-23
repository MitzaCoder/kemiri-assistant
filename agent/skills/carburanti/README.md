# carburanti

The cheapest fuel near the user or along a route, in Romania. A Go CLI,
standard library only, run through `scripts/carburanti` (see `SKILL.md`).

## Sources

- **Prices: Monitorul Prețurilor** (`monitorulpreturilor.info`, Consiliul
  Concurenței). Petrom, OMV, MOL, Lukoil, Rompetrol, SOCAR and Gazprom report
  their pump prices there; no independents or hypermarkets. The JSON API
  behind the site (`/pmonsvc/Gas/GetGasItemsByLatLon`) has no key and no
  documentation. What it does, found by trying:
  - one fuel category per call (`11` benzină, `12` benzină premium, `21`
    motorină, `22` motorină premium, `31` GPL); a list returns nothing;
  - circles of at most 5 km; larger ones return nothing, not an error;
  - at most 50 stations, the nearest with `OrderBy=dist`;
  - each station has an `updatedate`, and a network reports in one
    nationwide batch: every Petrom station carries the same time, as does
    every OMV, MOL, … station, about once a day at the network's own hour.
  - The server sends the wrong intermediate certificate. The right one,
    Sectigo Public Server Authentication CA DV R36, is embedded
    (`sectigo-dv-r36.pem`, from the certificate's AIA URL) and the chain is
    still verified against the system roots.
- **Places and routes: Nominatim and OSRM** (OpenStreetMap), or another
  provider (below).
- **The user's position: the Kemiri Assistant apps.** They send the device's GPS fix
  with each message; the web app's server writes it to
  `$KEMIRI_ASSISTANT_LOCATION_DIR/<session id>.json` and `latest.json`
  (`{ lat, lon, accuracy?, heading?, speed?, at }`). The CLI reads the
  session's fix (pi sets `PI_SESSION_ID` for every command), else the
  latest. Older than 15 minutes it says so; older than 3 hours it is not used.

## Cache

One JSON file, `$XDG_CACHE_HOME/carburanti/cache.json` (or
`CARBURANTI_CACHE`). `scripts/carburanti cache` shows it, `cache clear`
empties it.

**Tiles.** Queries are split into a fixed grid: 0.05° × 0.07° cells (about
5.5 km), each fetched as the circle that covers it, for one fuel category. A
query needs the cells its circle or route corridor touches, so nearby queries
and routes through the same towns share them, and a query only fetches the
cells it lacks. A cell that comes back full (50 stations) is split into four,
down to three levels (~700 m cells), so dense Bucharest is complete. Brand,
octane, radius and corridor are filtered locally, so every query over the
same cells reuses them, whatever its filters.

**Invalidation: network versions.** Because each network reports in one
batch, its newest `updatedate` is a version for all its stations. Each tile
keeps, per network, the newest `updatedate` among its stations; the cache
keeps the newest version seen for each network anywhere and when it was
first seen. A tile is stale when one of its networks got a newer version
after the tile was fetched: one fresh answer showing that Petrom reported
again makes every older tile with Petrom stations stale, across the
country. (A single station that reports later than its batch does not make
the tiles fetched with it stale.)

Versions have to be seen to be known, so:

| Tile                                                    | Used as is?                                                   |
| ------------------------------------------------------- | ------------------------------------------------------------- |
| a newer version of one of its networks was seen         | no, fetched again                                             |
| fetched < 1 h ago                                       | yes                                                           |
| its networks' versions confirmed by an answer < 20 min ago | yes                                                        |
| otherwise                                               | versions are checked first, then it is used or fetched again |
| older than 12 h                                         | fetched again                                                 |
| empty (no station sells the fuel there)                 | kept 7 days                                                   |
| split (it was full)                                     | the split is kept 30 days                                     |

The check fetches the cell at the user's position live, which the answer
needs most anyway, and, only if some network is not there, one small probe
in central Bucharest, where all of them are. So a repeated query costs at
most two requests, and none within 20 minutes.

If a fetch fails, older data is used and the answer says for which networks.

**Places** are kept 90 days. **Routes** are kept 6 hours; while the user drives
along a cached route (within 1 km of it) to the same destination, the rest of
it is reused instead of asking the router again.

## Routing providers

`CARBURANTI_ROUTER` picks who geocodes and routes:

- `osrm` (default): Nominatim and the OSRM demo server, at most one Nominatim
  request a second. `CARBURANTI_NOMINATIM_URL` and `CARBURANTI_OSRM_URL`
  point them at self-hosted instances.
- `cmd:<path>`: another CLI, e.g. one that asks Google Maps. It is called as

  ```
  <path> geocode <query>
    → {"name":"Brașov","lat":45.65,"lon":25.61}
  <path> route <lat,lon> [<lat,lon> …] <lat,lon>
    → {"distanceKm":182.4,"durationMin":166,"points":[[44.46,26.08],…]}
  ```

  JSON on stdout and exit status 0; on failure a message on stderr and a
  non-zero status. The middle points of `route` are stops on the way; points
  are `[lat, lon]`. The cache above means it is asked once per destination
  and trip, which suits a provider that must be used sparingly; pacing its
  own requests is up to it.

## Widget

With `KEMIRI_ASSISTANT_WIDGETS=1` (set by the Kemiri Assistant web app), `near` and `route` also
print a `fuel.stations` card on stderr: the result as in `--json`, with at
most 10 stations.

## Development

```bash
go vet ./... && go test ./...   # fake Monitorul and OSRM servers, no network
scripts/carburanti check        # the real sources
```
