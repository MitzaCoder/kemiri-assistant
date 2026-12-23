# vremea — vremea în România (Romanian weather CLI)

CLI Go pentru vremea din România, bazat pe **datele oficiale ANM** (Administrația
Națională de Meteorologie) cu fallback gratuit **Open-Meteo** și cross-check
european **MeteoAlarm**. Fără chei API, fără conturi.

```
┌──────────────────────────────┐
│ ANM (oficial)                │   prognoza-orase / starea-vremii
│ meteoromania.ro/wp-json/…    │   avertizari-generale / avertizari-nowcasting
├──────────────────────────────┤
│ Open-Meteo (fallback)        │   geocoding + forecast – orice localitate
├──────────────────────────────┤
│ MeteoAlarm / EUMETNET        │   feed Atom RO – avertizări europene (opțional)
└──────────────────────────────┘
```

## Build & run

```bash
./scripts/vremea --help   # compilează la prima rulare, apoi rulează
make test                 # go vet + teste unitare
make smoke                # teste pe datele live
```

Necesită doar Go ≥ 1.24 (`pkgs.go` / `brew install go`); fără dependențe externe
și fără biblioteci de sistem. `scripts/vremea` compilează un binar static
(`CGO_ENABLED=0`) pentru sistemul curent în `bin/<OS>-<CPU>/` (ignorat de git)
și îl recompilează când se schimbă sursele. Binarele nu se comit niciodată —
sunt specifice platformei.

Structură: `main.go` (CLI), `anm.go`, `openmeteo.go`, `meteoalarm.go` (surse),
`place.go` (localitate vs. munte), `render.go` (ieșire text), `text.go`
(diacritice, potrivire nume, coduri WMO),
`fetch.go` (HTTP + decodare JSON tolerantă).

## Utilizare

```bash
vremea now bucuresti                 # vremea actuală (stație ANM / Open-Meteo)
vremea hourly sinaia --hours 12      # prognoză pe ore, de la ora curentă (Open-Meteo)
vremea now sinaia munte              # stația montană SINAIA 1500, nu orașul
vremea hourly sinaia cota 2000       # model la 2000 m altitudine
vremea forecast cluj-napoca --days 7 # prognoză oficială ANM (10 orașe mari)
vremea forecast timisoara            # orice oraș → Open-Meteo
vremea alerts                        # atenționări/avertizări oficiale ANM + nowcasting
vremea alerts --meteoalarm           # + cross-check MeteoAlarm (Europa)
vremea overview sibiu                # now + forecast + alerts (implicit)
vremea uv sinaia                     # indice UV: acum + maximul zilei + protecție
vremea comfort sinaia                # resimțită la umbră + estimare „la soare” (radiație)
vremea cities                        # orașe cu prognoză oficială + stații
vremea check                         # verifică toate sursele de date
vremea --json                        # orice comandă acceptă ieșire JSON
```

Variabile de mediu: `VREMEA_CITY` (oraș implicit).

## Comportament

- **Potrivire oraș**: fără diacritice, case-insensitive („timisoara” = „Timișoara”).
- **10 orașe oficiale ANM** (prognoză): Arad, Botosani, Bucuresti, Cluj-Napoca,
  Constanta, Craiova, Iasi, Rm. Valcea, Sibiu, Sulina — orice altă localitate
  folosește Open-Meteo (rezoluție globală 1–11 km).
- **Vremea actuală**: potrivire automată cu stațiile ANM (~161 stații);
  dacă nu există potrivire unică, sunt listate candidații.
- **Localitate vs. munte**: „sinaia” = orașul (~818 m), niciodată stația
  „SINAIA 1500”. Stațiile montane numite după oraș (cu altitudinea în nume)
  se folosesc doar la cerere: „sinaia munte”, „sinaia 1500”; o altitudine dată
  („cota 2000”) e transmisă modelului Open-Meteo (`elevation`). Cuvinte ca
  „oraș”/„town” din nume sunt ignorate (`place.go`).
- **UV & confort**: `uv` = indice UV (acum + maximul zilei + categorie OMS +
  protecție); `comfort` = temperatură aer, umiditate, vânt, resimțită la umbră,
  radiație solară și o estimare euristică „la soare” (~0.02 °C/W/m² radiație
  directă, atenuată de vânt — nu e indice oficial). Ambele folosesc modelul
  Open-Meteo la altitudinea localității (afișată în ieșire).
- **Alerte**: coduri oficiale de culoare (🟡 galben / 🟠 portocaliu / 🔴 roșu)
  din `avertizari-generale` + `avertizari-nowcasting` („Nu exista date” =
  fără avertizări). Cu `--meteoalarm`, plus feed-ul Atom RO (42 de regiuni
  NUTS3), util ca notificare push prin PubSubHubbub.

## Note surse

- ANM: https://www.meteoromania.ro/wp-json/meteoapi/v2 (public, fără cheie)
- Open-Meteo: https://open-meteo.com (gratuit, non-comercial; comercial → plan plătit)
- MeteoAlarm: https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-romania (CC BY 4.0)