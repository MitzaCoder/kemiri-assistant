// vremea — Romanian weather CLI.
//
// Official data from ANM (Administrația Națională de Meteorologie) plus a free
// Open-Meteo fallback and an optional EUMETNET/MeteoAlarm cross-check.
//
// No API keys required. Sources:
//   - ANM: https://www.meteoromania.ro/wp-json/meteoapi/v2
//     (prognoza-orase, starea-vremii, avertizari-generale, avertizari-nowcasting)
//   - Open-Meteo: geocoding + forecast for any locality worldwide
//   - MeteoAlarm: https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-romania (optional)
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"
)

const (
	version        = "0.5.0"
	userAgent      = "vremea/" + version + " (Romania weather CLI)"
	anmBase        = "https://www.meteoromania.ro/wp-json/meteoapi/v2"
	omForecastAPI  = "https://api.open-meteo.com/v1/forecast"
	omGeoAPI       = "https://geocoding-api.open-meteo.com/v1/search"
	meteoalarmAtom = "https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-romania"
	defaultCity    = "Bucuresti"
)

const helpText = `vremea — vremea în România, oficial ANM (+ fallback Open-Meteo)

Utilizare:
  vremea [now|hourly|forecast|overview] [oraș] [opțiuni]
  vremea alerts [--meteoalarm] [opțiuni]
  vremea cities [căutare]
  vremea check
  vremea --help | --version

Comenzi:
  now [oraș]        Vremea actuală (stații ANM sau Open-Meteo)
  hourly [oraș]     Prognoză pe ore, de la ora curentă (Open-Meteo)
  forecast [oraș]   Prognoză pe mai multe zile (ANM oficial pentru 10 orașe mari)
  alerts            Avertizări/atenționări oficiale ANM (+ nowcasting)
  overview [oraș]   now + forecast + alerts într-o singură chemare (implicit)
  uv [oraș]         Indicele UV (acum + maximul zilei) + grad de protecție
  comfort [oraș]    Confort termic: resimțită la umbră + estimare „la soare”
  cities [cuvânt]   Lista orașelor cu prognoză oficială și a stațiilor ANM
  check             Verifică starea tuturor surselor de date

Localitate vs. munte:
  „sinaia” = orașul (~800 m), niciodată stația montană „SINAIA 1500”.
  Muntele doar la cerere: „sinaia munte”, „sinaia 1500”, „sinaia cota 2000”
  (o altitudine dată e folosită de model). „oraș”/„town” din nume sunt ignorate.

Opțiuni:
  --hours N         Ore de prognoză pentru hourly (implicit: 24; max 168)
  --days N          Număr de zile de prognoză (implicit: 5; overview: 3; max 10 ANM / 16 Open-Meteo)
  --meteoalarm      Adaugă cross-check MeteoAlarm (Europa, feed Atom RO)
  --json            Ieșire JSON structurată
  -h, --help        Acest mesaj
  --version         Versiunea

Loc: o localitate, „aici” (poziția GPS trimisă de aplicația Kemiri Assistant) sau
„lat,lon”. Implicit: poziția GPS, altfel $VREMEA_CITY sau "Bucuresti".
Fără chei API.
`

var commands = []string{"now", "hourly", "forecast", "overview", "alerts", "cities", "check", "uv", "comfort"}

// cityCommands take an optional city after the command; the words of an
// unquoted city ("sinaia oras") are joined back together.
var cityCommands = []string{"now", "hourly", "forecast", "overview", "uv", "comfort"}

const defaultHours = 24

type opts struct {
	command    string
	city       string
	days       int
	hours      int
	asJSON     bool
	meteoalarm bool
	search     string
}

// usageError is a command-line error that should be followed by the help text.
type usageError struct{ msg string }

func (e usageError) Error() string { return e.msg }

func parseArgs(args []string) (opts, error) {
	o := opts{days: -1, hours: -1, city: os.Getenv("VREMEA_CITY")}
	var positional []string
	for i := 0; i < len(args); i++ {
		a := args[i]
		switch {
		case a == "--json":
			o.asJSON = true
		case a == "--meteoalarm":
			o.meteoalarm = true
		case a == "--days" || strings.HasPrefix(a, "--days="), a == "--hours" || strings.HasPrefix(a, "--hours="):
			flag, v, ok := strings.Cut(a, "=")
			if !ok {
				i++
				if i >= len(args) {
					return o, fmt.Errorf("lipsește valoarea pentru %s", flag)
				}
				v = args[i]
			}
			n, err := strconv.Atoi(v)
			if err != nil || n < 0 {
				return o, fmt.Errorf("valoare invalidă pentru %s: %s", flag, v)
			}
			if flag == "--days" {
				o.days = n
			} else {
				o.hours = n
			}
		case a == "--version" || a == "-v":
			fmt.Println("vremea", version)
			os.Exit(0)
		case a == "--help" || a == "-h":
			fmt.Print(helpText)
			os.Exit(0)
		case strings.HasPrefix(a, "-"):
			return o, fmt.Errorf("opțiune necunoscută: %s", a)
		default:
			positional = append(positional, a)
		}
	}

	o.command = "overview"
	if len(positional) > 0 {
		o.command, positional = positional[0], positional[1:]
	}
	if !slices.Contains(commands, o.command) {
		return o, usageError{"comandă necunoscută: " + o.command}
	}
	named := false
	if len(positional) > 0 {
		switch {
		case slices.Contains(cityCommands, o.command):
			o.city, named = strings.Join(positional, " "), true
		case o.command == "cities":
			o.search = positional[0]
		}
	}
	// No place, or "aici": where the user's device is, when the Kemiri Assistant apps sent it.
	if !named || isHere(o.city) {
		if f := readGPS(time.Now()); f != nil {
			o.city = hereCity(f, time.Now())
		} else if named {
			return o, errors.New("nu am poziția GPS a utilizatorului; întreabă unde se află și dă localitatea")
		}
	}
	if o.city == "" {
		o.city = defaultCity
	}
	if o.hours < 0 {
		o.hours = defaultHours
		if o.days > 0 {
			o.hours = o.days * 24 // `hourly --days 2`
		}
	}
	if o.days < 0 {
		o.days = 5
		if o.command == "overview" {
			o.days = 3
		}
	}
	return o, nil
}

// report is a command result: rendered as text by default, or as JSON.
// Reports that implement widgeter also end their text with widget lines when
// the Kemiri Assistant web app asks for them (see widget.go).
type report interface {
	render(w io.Writer)
}

func emit(w io.Writer, r report, asJSON bool) error {
	if asJSON {
		return writeJSON(w, r)
	}
	// Widgets first: with `2>&1 | head` they are the lines that survive.
	if widgetsEnabled() {
		emitWidgets(widgetOut, r)
	}
	r.render(w)
	return nil
}

func writeJSON(w io.Writer, v any) error {
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	return enc.Encode(v)
}

func run(o opts, w io.Writer) error {
	switch o.command {
	case "now":
		r, err := buildNow(o.city)
		if err != nil {
			return err
		}
		return emit(w, r, o.asJSON)
	case "hourly":
		r, err := buildHourly(o.city, o.hours)
		if err != nil {
			return err
		}
		return emit(w, r, o.asJSON)
	case "forecast":
		r, err := buildForecast(o.city, o.days)
		if err != nil {
			return err
		}
		return emit(w, r, o.asJSON)
	case "alerts":
		return emit(w, buildAlerts(o.meteoalarm), o.asJSON)
	case "uv":
		r, err := buildUV(o.city)
		if err != nil {
			return err
		}
		return emit(w, r, o.asJSON)
	case "comfort":
		r, err := buildComfort(o.city)
		if err != nil {
			return err
		}
		return emit(w, r, o.asJSON)
	case "overview":
		r, err := buildOverview(o)
		if err != nil {
			return err
		}
		return emit(w, r, o.asJSON)
	case "cities":
		return emit(w, buildCities(o.search), o.asJSON)
	case "check":
		if !runCheck(w) {
			os.Exit(1)
		}
	}
	return nil
}

func main() {
	o, err := parseArgs(os.Args[1:])
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		if errors.As(err, new(usageError)) {
			fmt.Print(helpText)
		}
		os.Exit(1)
	}
	if err := run(o, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "⚠️", err)
		os.Exit(1)
	}
}
