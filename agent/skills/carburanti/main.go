// carburanti — the cheapest fuel near the user or along a route, in Romania.
//
// Prices from Monitorul Prețurilor (Consiliul Concurenței), which the big
// networks report to; routes and places from OSRM and Nominatim, or another
// provider (route.go). The user's position comes from the Kemiri Assistant apps' GPS
// (location.go). Answers are cached (cache.go). Standard library only.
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
	version   = "0.1.0"
	userAgent = "carburanti/" + version + " (Kemiri Assistant personal assistant; Romanian fuel prices)"
)

const helpText = `carburanti — cel mai ieftin carburant în jurul tău sau pe traseu (România)

Utilizare:
  carburanti near [loc] [opțiuni]         în jurul poziției GPS (sau al locului dat)
  carburanti route <destinație> [opțiuni] pe traseul de la poziția GPS la destinație
  carburanti gps                          ultima poziție GPS primită de la aplicație
  carburanti check                        verifică sursele de date
  carburanti cache [stats|clear]
  carburanti --help | --version

Opțiuni:
  --fuel F           ce carburant: 95 / benzină (implicit), 98, 99, 100, 100+, 102,
                     benzină premium, motorină / diesel, motorină premium, GPL
  --brand B[,B]      doar aceste rețele: petrom, omv, mol, lukoil, rompetrol, socar, gazprom
  --limit N          câte stații în text (implicit 5)
  --json             rezultatul ca JSON
  near:
  --radius KM        raza (max 20; implicit 5, lărgită la 10 și 20 dacă sunt sub 3 stații)
  --at LAT,LON       coordonate în loc de GPS
  --all-directions   în mers, arată și stațiile din spate
  route:
  --from LOC         plecarea (implicit poziția GPS); loc sau LAT,LON
  --via LOC          oprire pe drum (se poate repeta)
  --corridor KM      cât de departe de traseu (implicit 1.5)
  --max-km KM        doar în primii KM ai traseului (de ex. autonomia rămasă)

Locurile se dau cum le spune utilizatorul („Brașov”, „Sinaia”, „Piața Romană”).
`

type args struct {
	pos   []string
	vals  map[string][]string
	flags map[string]bool
}

var valueFlags = []string{"fuel", "brand", "limit", "radius", "at", "from", "via", "corridor", "max-km"}
var boolFlags = []string{"json", "all-directions", "help", "version"}

func parseArgs(in []string) (args, error) {
	a := args{vals: map[string][]string{}, flags: map[string]bool{}}
	for i := 0; i < len(in); i++ {
		s := in[i]
		if !strings.HasPrefix(s, "--") {
			a.pos = append(a.pos, s)
			continue
		}
		name, val, hasVal := strings.Cut(s[2:], "=")
		switch {
		case slices.Contains(boolFlags, name):
			a.flags[name] = true
		case slices.Contains(valueFlags, name):
			if !hasVal {
				if i+1 >= len(in) {
					return a, fmt.Errorf("--%s vrea o valoare", name)
				}
				i++
				val = in[i]
			}
			a.vals[name] = append(a.vals[name], val)
		default:
			return a, fmt.Errorf("opțiune necunoscută --%s (vezi --help)", name)
		}
	}
	return a, nil
}

func (a args) str(name string) string {
	if v := a.vals[name]; len(v) > 0 {
		return v[len(v)-1]
	}
	return ""
}

func (a args) num(name string, def float64) (float64, error) {
	s := a.str(name)
	if s == "" {
		return def, nil
	}
	v, err := strconv.ParseFloat(strings.Replace(s, ",", ".", 1), 64)
	if err != nil || v < 0 {
		return 0, fmt.Errorf("--%s vrea un număr pozitiv", name)
	}
	return v, nil
}

func main() {
	if err := run(os.Args[1:], os.Stdout, time.Now()); err != nil {
		fmt.Fprintln(os.Stderr, "carburanti: "+err.Error())
		os.Exit(1)
	}
}

func run(argv []string, out io.Writer, now time.Time) error {
	a, err := parseArgs(argv)
	if err != nil {
		return err
	}
	if a.flags["version"] {
		fmt.Fprintln(out, "carburanti "+version)
		return nil
	}
	if a.flags["help"] || len(a.pos) == 0 {
		fmt.Fprint(out, helpText)
		return nil
	}
	cmd, rest := a.pos[0], a.pos[1:]
	c := loadCache(cachePath())
	defer func() {
		if err := c.save(now); err != nil {
			fmt.Fprintln(os.Stderr, "carburanti: cache nesalvat: "+err.Error())
		}
	}()

	switch cmd {
	case "near", "route":
		return search(cmd, rest, a, c, out, now)
	case "gps":
		return showGPS(out, now)
	case "check":
		return check(out, c, now)
	case "cache":
		return cacheCmd(rest, c, out, now)
	default:
		return fmt.Errorf("comandă necunoscută %q (vezi --help)", cmd)
	}
}

func search(cmd string, rest []string, a args, c *Cache, out io.Writer, now time.Time) error {
	f, err := parseFuel(a.str("fuel"))
	if err != nil {
		return err
	}
	flt := filters{fuel: f, brands: parseBrands(a.str("brand"))}
	limit, err := a.num("limit", 5)
	if err != nil {
		return err
	}
	p, err := newProvider()
	if err != nil {
		return err
	}

	var res result
	var g *gathering
	switch cmd {
	case "near":
		radius, err := a.num("radius", 0)
		if err != nil {
			return err
		}
		if radius > nearRadii[len(nearRadii)-1] {
			return fmt.Errorf("--radius cel mult %v km", nearRadii[len(nearRadii)-1])
		}
		o, err := locate(a.str("at"), strings.Join(rest, " "), p, c, now)
		if err != nil {
			return err
		}
		res, g = searchNear(o, flt, radius, a.flags["all-directions"], c, now)
		if o.note != "" {
			res.Notes = append(res.Notes, o.note)
		}
	case "route":
		to := strings.Join(rest, " ")
		if to == "" {
			return errors.New("route vrea destinația, de ex. `route Brașov`")
		}
		from := a.str("from")
		o, err := locate("", from, p, c, now)
		if err != nil {
			return err
		}
		dest, err := geocodeCached(p, to, c, now)
		if err != nil {
			return err
		}
		var via []Place
		for _, v := range a.vals["via"] {
			pl, err := geocodeCached(p, v, c, now)
			if err != nil {
				return err
			}
			via = append(via, pl)
		}
		corridorKm, err := a.num("corridor", 1.5)
		if err != nil {
			return err
		}
		maxKm, err := a.num("max-km", 0)
		if err != nil {
			return err
		}
		res, g, err = searchRoute(o, dest, via, flt, max(corridorKm, 0.2), maxKm, p, c, now)
		if err != nil {
			return err
		}
		if o.note != "" {
			res.Notes = append(res.Notes, o.note)
		}
	}
	res.Data = g.summary()

	if widgetsEnabled() && !a.flags["json"] {
		emitWidget(widgetOut, res)
	}
	if a.flags["json"] {
		enc := json.NewEncoder(out)
		enc.SetIndent("", "  ")
		return enc.Encode(res)
	}
	writeText(out, res, int(limit))
	return nil
}

func showGPS(out io.Writer, now time.Time) error {
	fix, err := readGPS()
	if err != nil {
		return err
	}
	if fix == nil {
		fmt.Fprintln(out, "Nicio poziție GPS de la aplicația Kemiri Assistant (KEMIRI_ASSISTANT_LOCATION_DIR nesetat sau gol).")
		return nil
	}
	fmt.Fprintf(out, "Poziție GPS: %.5f, %.5f, de acum %s", fix.Lat, fix.Lon, humanAge(now.Sub(fix.At)))
	if fix.Accuracy != nil {
		fmt.Fprintf(out, ", ±%.0f m", *fix.Accuracy)
	}
	if h, ok := fix.moving(now); ok {
		fmt.Fprintf(out, ", în mers spre %s cu %.0f km/h", compassPoint(h), *fix.Speed*3.6)
	}
	fmt.Fprintln(out)
	return nil
}

func check(out io.Writer, c *Cache, now time.Time) error {
	ok := true
	start := time.Now()
	if f, err := fetchCircle(catDiesel, probePoint, 1); err != nil {
		ok = false
		fmt.Fprintf(out, "✗ Monitorul Prețurilor: %v\n", err)
	} else {
		fmt.Fprintf(out, "✓ Monitorul Prețurilor: %d stații lângă Universitate (%s)\n", len(f.stations), time.Since(start).Round(time.Millisecond))
		for _, s := range f.stations {
			c.observeNetwork(s.Network, s.Updated, now)
		}
	}
	p, err := newProvider()
	if err != nil {
		return err
	}
	start = time.Now()
	if r, err := p.route([]point{probePoint, {44.4268, 26.1025}}); err != nil {
		ok = false
		fmt.Fprintf(out, "✗ trasee (%s): %v\n", p.name(), err)
	} else {
		fmt.Fprintf(out, "✓ trasee (%s): %s (%s)\n", p.name(), km(r.DistanceKm), time.Since(start).Round(time.Millisecond))
	}
	if err := showGPS(out, now); err != nil {
		fmt.Fprintf(out, "✗ GPS: %v\n", err)
	}
	if !ok {
		return errors.New("unele surse nu răspund")
	}
	return nil
}

func cacheCmd(rest []string, c *Cache, out io.Writer, now time.Time) error {
	sub := "stats"
	if len(rest) > 0 {
		sub = rest[0]
	}
	switch sub {
	case "clear":
		*c = *newCache(c.path)
		if err := c.clear(); err != nil {
			return err
		}
		fmt.Fprintln(out, "Cache golit: "+c.path)
	case "stats":
		states := map[tileState]int{}
		for k := range c.Tiles {
			states[c.state(k, now)]++
		}
		fmt.Fprintf(out, "Cache: %s\n", c.path)
		fmt.Fprintf(out, "Zone: %d (%d proaspete, %d neverificate, %d vechi); stații: %d; locuri: %d; trasee: %d\n",
			len(c.Tiles), states[tileFresh], states[tileUnverified], states[tileStale], len(c.Stations), len(c.Places), len(c.Routes))
		nets := make([]string, 0, len(c.Networks))
		for n := range c.Networks {
			nets = append(nets, n)
		}
		slices.Sort(nets)
		for _, n := range nets {
			v := c.Networks[n]
			fmt.Fprintf(out, "  %-10s raportare %s, confirmată acum %s\n", n, v.Version.In(bucharest).Format("02.01 15:04"), humanAge(now.Sub(v.Seen)))
		}
	default:
		return fmt.Errorf("cache %q: stats sau clear", sub)
	}
	return nil
}

func minutes(m float64) time.Duration { return time.Duration(m * float64(time.Minute)) }
