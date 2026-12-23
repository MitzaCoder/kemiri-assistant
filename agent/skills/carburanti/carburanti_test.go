package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestParseFuel(t *testing.T) {
	cases := []struct {
		in       string
		category string
		octane   int
	}{
		{"", catPetrol, 0},
		{"95", catPetrol, 0},
		{"benzină", catPetrol, 0},
		{"normal 95", catPetrol, 0},
		{"premium ron 98", catPetrolPremium, 98},
		{"98", catPetrolPremium, 98},
		{"benzina 99", catPetrolPremium, 99},
		{"100+", catPetrolPremium, 100},
		{"102", catPetrolPremium, 102},
		{"benzină premium", catPetrolPremium, 0},
		{"diesel", catDiesel, 0},
		{"Motorină", catDiesel, 0},
		{"diesel premium", catDieselPremium, 0},
		{"motorina extra", catDieselPremium, 0},
		{"GPL", catLPG, 0},
		{"lpg", catLPG, 0},
	}
	for _, c := range cases {
		f, err := parseFuel(c.in)
		if err != nil || f.Category != c.category || f.MinOctane != c.octane {
			t.Errorf("parseFuel(%q) = %+v, %v; want %s %d", c.in, f, err, c.category, c.octane)
		}
	}
	if _, err := parseFuel("kerosen"); err == nil {
		t.Error("kerosen should not parse")
	}
	if _, err := parseFuel("încărcare electrică"); err == nil {
		t.Error("EV charging is not covered")
	}
}

func TestOctane(t *testing.T) {
	cases := map[string]int{
		"Benzina Extra 99":         99,
		"EfixS Benzina 98 ":        98,
		"OMV MaxxMotion 100 plus":  100,
		"BENZINA RACING FUEL 102+": 102,
		"ECTO 100":                 100,
		"Efix Motorina 51":         0,
		"G-Drive":                  0,
	}
	for in, want := range cases {
		if got := octane(in); got != want {
			t.Errorf("octane(%q) = %d, want %d", in, got, want)
		}
	}
	f, _ := parseFuel("100+")
	if f.matches("EfixS Benzina 98") || !f.matches("ECTO 100") || !f.matches("BENZINA RACING FUEL 102+") {
		t.Error("100+ should take 100 and 102, not 98")
	}
}

func TestCells(t *testing.T) {
	for _, lat := range []float64{43.6, 45.5, 48.3} {
		c := cellAt(point{lat, 25})
		for c.level <= maxLevel {
			lo, hi := c.bounds()
			// The circle covers the whole cell and respects the API's limit.
			for _, corner := range []point{lo, hi, {lo.Lat, hi.Lon}, {hi.Lat, lo.Lon}} {
				if d := distKm(c.center(), corner); d > c.radiusKm() {
					t.Fatalf("level %d at %.1f: corner %.2f km > radius %.2f", c.level, lat, d, c.radiusKm())
				}
			}
			if c.radiusKm() > maxRadius {
				t.Fatalf("radius %.2f over the API limit", c.radiusKm())
			}
			ch := c.children()[3]
			if _, chHi := ch.bounds(); math.Abs(chHi.Lat-hi.Lat) > 1e-9 || math.Abs(chHi.Lon-hi.Lon) > 1e-9 {
				t.Fatalf("children do not tile the parent")
			}
			c = ch
		}
	}
	p := point{44.4268, 26.1025}
	cells := cellsAround(p, 5)
	if cells[0] != cellAt(p) {
		t.Errorf("nearest cell first: got %v", cells[0])
	}
	for _, c := range cells {
		if c.distKm(p) > 5 {
			t.Errorf("cell %v is %.1f km away", c, c.distKm(p))
		}
	}
}

func TestPolyline(t *testing.T) {
	// A straight line north, ~11.1 km per 0.1°.
	line := newPolyline([]point{{44.0, 26.0}, {44.1, 26.0}, {44.2, 26.0}})
	if l := line.lengthKm(); math.Abs(l-22.24) > 0.05 {
		t.Fatalf("length %.2f", l)
	}
	pr := line.project(point{44.15, 26.01})
	if math.Abs(pr.AlongKm-16.68) > 0.05 || math.Abs(pr.OffKm-0.8) > 0.05 {
		t.Errorf("project = %+v", pr)
	}
	rest := line.from(point{44.1, 26.0})
	if math.Abs(rest.lengthKm()-11.12) > 0.05 {
		t.Errorf("from: %.2f km left", rest.lengthKm())
	}
	if s := line.samples(2); len(s) != 13 || s[0] != line.pts[0] || s[len(s)-1] != line.pts[2] {
		t.Errorf("samples: %d", len(s))
	}
}

// fakeMP is Monitorul Prețurilor as it behaves: circles of at most 5 km, one
// category per call, the nearest 50, nothing (not an error) otherwise.
type fakeMP struct {
	mu       sync.Mutex
	stations []fakeStation
	calls    atomic.Int32
}

type fakeStation struct {
	id, network string
	at          point
	updated     time.Time
	prices      map[string]float64 // category → price
	product     string
}

func (f *fakeMP) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.calls.Add(1)
	q := r.URL.Query()
	lat, _ := strconv.ParseFloat(q.Get("lat"), 64)
	lon, _ := strconv.ParseFloat(q.Get("lon"), 64)
	buffer, _ := strconv.Atoi(q.Get("buffer"))
	cat := q.Get("CSVGasCatalogProductIds")
	var out mpItems
	if buffer > 5000 || cat == "" || strings.Contains(cat, ",") {
		json.NewEncoder(w).Encode(struct{}{})
		return
	}
	f.mu.Lock()
	type near struct {
		s fakeStation
		d float64
	}
	var ns []near
	for _, s := range f.stations {
		if _, ok := s.prices[cat]; ok {
			if d := distKm(point{lat, lon}, s.at); d*1000 <= float64(buffer) {
				ns = append(ns, near{s, d})
			}
		}
	}
	f.mu.Unlock()
	slices.SortFunc(ns, func(a, b near) int { return int(math.Copysign(1, a.d-b.d)) })
	for _, n := range ns[:min(50, len(ns))] {
		s := n.s
		st := struct {
			ID         string `json:"id"`
			Name       string `json:"name"`
			UpdateDate string `json:"updatedate"`
			Network    struct {
				ID   string `json:"id"`
				Name string `json:"name"`
			} `json:"network"`
			Addr struct {
				Text     string `json:"addrstring"`
				Location struct {
					Lat float64 `json:"Lat"`
					Lon float64 `json:"Lon"`
				} `json:"location"`
			} `json:"addr"`
		}{ID: s.id, Name: "Stația " + s.id, UpdateDate: s.updated.In(bucharest).Format("02/01/2006 15:04 ")}
		st.Network.ID, st.Network.Name = s.network, s.network
		st.Addr.Text = "Strada " + s.id
		st.Addr.Location.Lat, st.Addr.Location.Lon = s.at.Lat, s.at.Lon
		out.Stations = append(out.Stations, st)
		out.Products = append(out.Products, struct {
			StationID string  `json:"stationid"`
			Name      string  `json:"name"`
			Price     float64 `json:"price"`
		}{s.id, s.product, s.prices[cat]})
	}
	json.NewEncoder(w).Encode(out)
}

// report makes a network report again: new time, new price, every station.
func (f *fakeMP) report(network string, at time.Time, price float64) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for i := range f.stations {
		if f.stations[i].network == network {
			f.stations[i].updated = at
			f.stations[i].prices[catDiesel] = price
		}
	}
}

var t0 = time.Date(2026, 9, 27, 12, 0, 0, 0, bucharest)

// newFakeMP puts n×n stations on a grid around c, spaced km apart, the
// networks taking turns.
func newFakeMP(t *testing.T, c point, n int, km float64) *fakeMP {
	f := &fakeMP{}
	ky, kx := kmPerDeg(c.Lat)
	nets := []string{"PETROM", "OMV", "MOL", "LUKOIL"}
	for i := range n {
		for j := range n {
			net := nets[(i*n+j)%len(nets)]
			f.stations = append(f.stations, fakeStation{
				id:      fmt.Sprintf("S%d_%d", i, j),
				network: net,
				at:      point{c.Lat + (float64(i)-float64(n)/2)*km/ky, c.Lon + (float64(j)-float64(n)/2)*km/kx},
				updated: t0.Add(-10 * time.Hour),
				prices:  map[string]float64{catDiesel: 7 + float64((i*n+j)%7)/100},
				product: "Motorina",
			})
		}
	}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	old := mpBase
	mpBase = srv.URL
	t.Cleanup(func() { mpBase = old })
	return f
}

func diesel() filters { f, _ := parseFuel("diesel"); return filters{fuel: f} }

func near(t *testing.T, c *Cache, p point, now time.Time) (result, *gathering) {
	t.Helper()
	return searchNear(origin{point: p, Label: "test"}, diesel(), 5, true, c, now)
}

func TestNearCachesAndReuses(t *testing.T) {
	center := point{45.65, 25.60}
	mp := newFakeMP(t, center, 12, 1.5)
	c := newCache(filepath.Join(t.TempDir(), "cache.json"))

	res, g := near(t, c, center, t0)
	if len(res.Stations) == 0 || g.fetched == 0 || g.fromCache != 0 {
		t.Fatalf("first query: %d stations, %d fetched, %d cached", len(res.Stations), g.fetched, g.fromCache)
	}
	for i := 1; i < len(res.Stations); i++ {
		if res.Stations[i].Price < res.Stations[i-1].Price {
			t.Fatal("not sorted by price")
		}
	}

	// The same spot ten minutes later: all from the cache.
	calls := mp.calls.Load()
	if _, g = near(t, c, center, t0.Add(10*time.Minute)); mp.calls.Load() != calls || g.fetched != 0 {
		t.Fatalf("the same query made %d requests", mp.calls.Load()-calls)
	}
	// 800 m further: the same cells, plus at most a couple the circle now reaches.
	if _, g = near(t, c, point{center.Lat + 0.007, center.Lon}, t0.Add(10*time.Minute)); g.fetched > 2 || g.fromCache < 5 {
		t.Fatalf("nearby query: %d fetched, %d from the cache", g.fetched, g.fromCache)
	}

	// The cache survives a restart.
	if err := c.save(t0); err != nil {
		t.Fatal(err)
	}
	c2 := loadCache(c.path)
	if _, g := near(t, c2, center, t0.Add(15*time.Minute)); g.fetched != 0 {
		t.Fatalf("reloaded cache fetched %d", g.fetched)
	}
}

func TestNetworkReportInvalidates(t *testing.T) {
	center := point{45.65, 25.60}
	mp := newFakeMP(t, center, 12, 1.5)
	c := newCache(filepath.Join(t.TempDir(), "cache.json"))
	near(t, c, center, t0)

	// Two hours later nothing changed: one live answer (the origin's cell)
	// confirms the versions, the rest comes from the cache.
	calls := mp.calls.Load()
	res, _ := near(t, c, center, t0.Add(2*time.Hour))
	if n := mp.calls.Load() - calls; n > 2 {
		t.Fatalf("unchanged data: %d requests, want at most 2", n)
	}

	// Then Petrom reports new prices. The live answer at the origin shows
	// it, and every cached tile with Petrom stations goes stale.
	later := t0.Add(4 * time.Hour)
	mp.report("PETROM", later.Add(-time.Minute), 6.5)
	res, g := near(t, c, center, later)
	if res.Stations[0].Network != "PETROM" || res.Stations[0].Price != 6.5 {
		t.Fatalf("cheapest = %s %.2f, want Petrom's new 6.50", res.Stations[0].Network, res.Stations[0].Price)
	}
	for _, h := range res.Stations {
		if h.Network == "PETROM" && h.Price != 6.5 {
			t.Fatalf("old Petrom price %.2f left at %s", h.Price, h.ID)
		}
	}
	if len(g.stale) != 0 {
		t.Errorf("stale networks after refresh: %v", g.stale)
	}
}

func TestSinglePriceUpdateIsNotStale(t *testing.T) {
	// One station reporting later than its network's batch must not make the
	// tiles fetched alongside it look stale.
	center := point{45.65, 25.60}
	mp := newFakeMP(t, center, 12, 1.5)
	mp.stations[0].updated = t0.Add(-time.Hour)
	c := newCache(filepath.Join(t.TempDir(), "cache.json"))
	near(t, c, center, t0)
	for k := range c.Tiles {
		if st := c.state(k, t0.Add(time.Minute)); st != tileFresh {
			t.Fatalf("tile %s is %s right after fetching", k, st)
		}
	}
}

func TestFullCellsSplit(t *testing.T) {
	center := point{44.4268, 26.1025}
	newFakeMP(t, center, 30, 0.25) // 900 stations in 7.5 km
	c := newCache(filepath.Join(t.TempDir(), "cache.json"))
	res, _ := searchNear(origin{point: center}, diesel(), 3, true, c, t0)
	var split int
	for _, tl := range c.Tiles {
		if tl.Split {
			split++
		}
	}
	if split == 0 {
		t.Fatal("no cell was split")
	}
	// Every station within 3 km is found despite the 50 cap.
	want := 0
	for i := range 30 {
		for j := range 30 {
			ky, kx := kmPerDeg(center.Lat)
			p := point{center.Lat + (float64(i)-15)*0.25/ky, center.Lon + (float64(j)-15)*0.25/kx}
			if distKm(center, p) <= 3 {
				want++
			}
		}
	}
	if len(res.Stations) != want {
		t.Fatalf("found %d stations within 3 km, want %d", len(res.Stations), want)
	}
}

func TestMovingSkipsStationsBehind(t *testing.T) {
	center := point{45.65, 25.60}
	newFakeMP(t, center, 12, 1.5)
	c := newCache(filepath.Join(t.TempDir(), "cache.json"))
	north := 0.0
	res, _ := searchNear(origin{point: center, Heading: &north}, diesel(), 5, false, c, t0)
	if res.Behind == 0 {
		t.Fatal("nothing skipped")
	}
	for _, h := range res.Stations {
		if h.DistanceKm > 0.5 && angleDiff(h.Bearing, 0) > 90 {
			t.Fatalf("%s is behind (bearing %.0f)", h.ID, h.Bearing)
		}
	}
}

// fakeOSRM answers any route with a straight line through its stops.
func fakeOSRM(t *testing.T) *atomic.Int32 {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		spec := strings.TrimPrefix(r.URL.Path, "/route/v1/driving/")
		var coords [][2]float64
		var pts []point
		for _, s := range strings.Split(spec, ";") {
			var lon, lat float64
			fmt.Sscanf(s, "%f,%f", &lon, &lat)
			pts = append(pts, point{lat, lon})
		}
		line := newPolyline(pts)
		for _, p := range line.samples(0.5) {
			coords = append(coords, [2]float64{p.Lon, p.Lat})
		}
		fmt.Fprintf(w, `{"code":"Ok","routes":[{"distance":%f,"duration":%f,"geometry":{"coordinates":%s}}]}`,
			line.lengthKm()*1000, line.lengthKm()*40, mustJSON(coords))
	}))
	t.Cleanup(srv.Close)
	t.Setenv("CARBURANTI_OSRM_URL", srv.URL)
	t.Setenv("CARBURANTI_ROUTER", "")
	return &calls
}

func mustJSON(v any) string { b, _ := json.Marshal(v); return string(b) }

func TestRouteReusedWhileDriving(t *testing.T) {
	center := point{45.65, 25.60}
	newFakeMP(t, center, 12, 1.5)
	calls := fakeOSRM(t)
	p, _ := newProvider()
	c := newCache(filepath.Join(t.TempDir(), "cache.json"))
	start := point{45.60, 25.60}
	dest := Place{Name: "Nord", Lat: 45.72, Lon: 25.60}

	res, _, err := searchRoute(origin{point: start}, dest, nil, diesel(), 1, 0, p, c, t0)
	if err != nil {
		t.Fatal(err)
	}
	if res.Route.Reused || calls.Load() != 1 || len(res.Stations) == 0 {
		t.Fatalf("first route: reused=%v calls=%d stations=%d", res.Route.Reused, calls.Load(), len(res.Stations))
	}
	for _, h := range res.Stations {
		if *h.OffKm > 1 {
			t.Fatalf("%s is %.2f km off the route", h.ID, *h.OffKm)
		}
	}

	// 5 km on, 300 m beside the road: the rest of the same route.
	res, g, err := searchRoute(origin{point: point{45.645, 25.604}}, dest, nil, diesel(), 1, 0, p, c, t0.Add(5*time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	if !res.Route.Reused || calls.Load() != 1 || g.fetched != 0 {
		t.Fatalf("second route: reused=%v router calls=%d fetched=%d", res.Route.Reused, calls.Load(), g.fetched)
	}
	if math.Abs(res.Route.DistanceKm-8.4) > 0.3 {
		t.Errorf("distance left %.1f km, want ~8.4", res.Route.DistanceKm)
	}
	for _, h := range res.Stations {
		if h.Lat < 45.64 {
			t.Fatalf("%s is behind the user", h.ID)
		}
	}

	// A different destination is a new route.
	if res, _, _ := searchRoute(origin{point: start}, Place{Lat: 45.60, Lon: 25.75}, nil, diesel(), 1, 0, p, c, t0); res.Route.Reused || calls.Load() != 2 {
		t.Fatal("another destination reused the route")
	}
}

func TestCommandProvider(t *testing.T) {
	dir := t.TempDir()
	script := filepath.Join(dir, "maps")
	os.WriteFile(script, []byte(`#!/bin/sh
case "$1" in
geocode) echo '{"name":"Brașov","lat":45.65,"lon":25.61}' ;;
route) echo '{"distanceKm":10,"durationMin":12,"points":[[45.60,25.60],[45.65,25.61]]}' ;;
*) echo "nope" >&2; exit 2 ;;
esac
`), 0o755)
	t.Setenv("CARBURANTI_ROUTER", "cmd:"+script)
	p, err := newProvider()
	if err != nil {
		t.Fatal(err)
	}
	pl, err := p.geocode("brasov")
	if err != nil || pl.Name != "Brașov" || pl.Lat != 45.65 {
		t.Fatalf("geocode = %+v, %v", pl, err)
	}
	r, err := p.route([]point{{45.6, 25.6}, {45.65, 25.61}})
	if err != nil || r.DistanceKm != 10 || len(r.Points) != 2 || r.Points[1] != (point{45.65, 25.61}) {
		t.Fatalf("route = %+v, %v", r, err)
	}
	if err := (&commandProvider{path: script}).run(&struct{}{}, "bad"); err == nil || !strings.Contains(err.Error(), "nope") {
		t.Fatalf("error should carry stderr: %v", err)
	}
}

func TestReadGPS(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("KEMIRI_ASSISTANT_LOCATION_DIR", dir)
	t.Setenv("PI_SESSION_ID", "abc")
	if f, err := readGPS(); f != nil || err != nil {
		t.Fatalf("no files: %v %v", f, err)
	}
	write := func(name string, lat float64, at time.Time) {
		os.WriteFile(filepath.Join(dir, name), []byte(fmt.Sprintf(`{"lat":%f,"lon":26.1,"accuracy":12,"heading":90,"speed":20,"at":%q,"place":{"name":"Sinaia"}}`, lat, at.Format(time.RFC3339))), 0o644)
	}
	write("latest.json", 44.5, t0)
	if f, _ := readGPS(); f == nil || f.Lat != 44.5 {
		t.Fatalf("latest: %+v", f)
	}
	write("abc.json", 44.4, t0.Add(-time.Minute))
	f, _ := readGPS()
	if f == nil || f.Lat != 44.4 {
		t.Fatalf("the session's own fix comes first: %+v", f)
	}
	if h, ok := f.moving(t0); !ok || h != 90 {
		t.Error("20 m/s east is moving")
	}

	o, err := locate("", "", nil, newCache(""), t0.Add(30*time.Minute))
	if err != nil || o.note == "" || o.Heading != nil || o.Place != "Sinaia" {
		t.Errorf("a 31-minute-old fix: used with a note, no heading: %+v %v", o, err)
	}
	if _, err := locate("", "", nil, newCache(""), t0.Add(4*time.Hour)); err == nil {
		t.Error("a 4-hour-old fix should not be used")
	}
}

func TestWidgetLine(t *testing.T) {
	center := point{45.65, 25.60}
	newFakeMP(t, center, 12, 1.5)
	c := newCache(filepath.Join(t.TempDir(), "cache.json"))
	res, _ := near(t, c, center, t0)
	var buf bytes.Buffer
	emitWidget(&buf, res)
	line := strings.TrimSpace(buf.String())
	if !strings.HasPrefix(line, widgetPrefix) {
		t.Fatalf("no widget prefix: %q", line[:40])
	}
	var card struct {
		Type     string `json:"type"`
		Mode     string `json:"mode"`
		Stations []struct {
			Price float64 `json:"price"`
		} `json:"stations"`
		Total int `json:"total"`
	}
	if err := json.Unmarshal([]byte(strings.TrimPrefix(line, widgetPrefix)), &card); err != nil {
		t.Fatal(err)
	}
	if card.Type != "fuel.stations" || card.Mode != "near" || len(card.Stations) != widgetLimit || card.Total <= widgetLimit {
		t.Fatalf("card: %s %s %d/%d", card.Type, card.Mode, len(card.Stations), card.Total)
	}
}

// A Nominatim answer whose coordinates do not parse must be an error, not a
// silent place at lat 0, lon 0 (the old fmt.Sscan ignored its error).
func TestGeocodeBadCoordinates(t *testing.T) {
	for _, tc := range []struct{ name, body string }{
		{"unparsable", `[{"name":"X","display_name":"X, Romania","lat":"nope","lon":"26.1"}]`},
		{"out of range", `[{"name":"X","display_name":"X, Romania","lat":"95","lon":"26.1"}]`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				fmt.Fprint(w, tc.body)
			}))
			t.Cleanup(srv.Close)
			t.Setenv("CARBURANTI_NOMINATIM_URL", srv.URL)
			t.Setenv("CARBURANTI_ROUTER", "")
			p, err := newProvider()
			if err != nil {
				t.Fatal(err)
			}
			if _, err := p.geocode("x"); err == nil {
				t.Fatal("bad coordinates must be an error, not lat 0")
			}
		})
	}
}
