package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/url"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Geocoding and routing sit behind two small interfaces so another provider
// can replace the open services. CARBURANTI_ROUTER picks it:
//
//	osrm (default)  Nominatim for places, OSRM for routes; their URLs can
//	                point at self-hosted instances (CARBURANTI_NOMINATIM_URL,
//	                CARBURANTI_OSRM_URL).
//	cmd:<path>      another CLI, called as
//	                  <path> geocode <query>
//	                    → {"name":"Brașov","lat":45.65,"lon":25.61}
//	                  <path> route <lat,lon> [<lat,lon> …] <lat,lon>
//	                    → {"distanceKm":182.4,"durationMin":166,
//	                       "points":[[44.46,26.08],…]}
//	                with the JSON on stdout and exit status 0; on failure,
//	                a message on stderr and a non-zero status. Points are
//	                [lat, lon]; the middle ones of a route are stops on the way.
//
// Places and routes are cached, and a route is reused while the user drives
// along it, so a provider that must be used sparingly is asked rarely.

type geocoder interface {
	geocode(q string) (Place, error)
}

type router interface {
	route(stops []point) (routeResult, error)
}

type provider interface {
	geocoder
	router
	name() string
}

type routeResult struct {
	Points      []point
	DistanceKm  float64
	DurationMin float64
}

func newProvider() (provider, error) {
	switch v := os.Getenv("CARBURANTI_ROUTER"); {
	case v == "" || v == "osrm":
		return &openServices{
			nominatim: envOr("CARBURANTI_NOMINATIM_URL", "https://nominatim.openstreetmap.org"),
			osrm:      envOr("CARBURANTI_OSRM_URL", "https://router.project-osrm.org"),
		}, nil
	case strings.HasPrefix(v, "cmd:"):
		return &commandProvider{path: strings.TrimPrefix(v, "cmd:")}, nil
	default:
		return nil, fmt.Errorf("CARBURANTI_ROUTER=%q: folosește „osrm” sau „cmd:<cale>”", v)
	}
}

func envOr(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return strings.TrimRight(v, "/")
	}
	return def
}

// openServices: Nominatim (OpenStreetMap) and the OSRM demo server. Both ask
// for light use: an identifying User-Agent, at most one Nominatim request a
// second.
type openServices struct {
	nominatim, osrm string
	mu              sync.Mutex
	lastNominatim   time.Time
}

func (o *openServices) name() string { return "osrm" }

func (o *openServices) geocode(q string) (Place, error) {
	o.mu.Lock()
	if wait := time.Second - time.Since(o.lastNominatim); wait > 0 {
		time.Sleep(wait)
	}
	o.lastNominatim = time.Now()
	o.mu.Unlock()

	u := o.nominatim + "/search?format=jsonv2&limit=1&countrycodes=ro&accept-language=ro&q=" + url.QueryEscape(q)
	var res []struct {
		Name        string `json:"name"`
		DisplayName string `json:"display_name"`
		Lat         string `json:"lat"`
		Lon         string `json:"lon"`
	}
	if err := getJSON(client, u, &res); err != nil {
		return Place{}, err
	}
	if len(res) == 0 {
		return Place{}, fmt.Errorf("nu găsesc locul %q în România", q)
	}
	lat, err := strconv.ParseFloat(res[0].Lat, 64)
	if err != nil || math.Abs(lat) > 90 {
		return Place{}, fmt.Errorf("coordonată invalidă de la Nominatim: %q", res[0].Lat)
	}
	lon, err := strconv.ParseFloat(res[0].Lon, 64)
	if err != nil || math.Abs(lon) > 180 {
		return Place{}, fmt.Errorf("coordonată invalidă de la Nominatim: %q", res[0].Lon)
	}
	p := Place{Lat: lat, Lon: lon}
	p.Name = res[0].Name
	if parts := strings.Split(res[0].DisplayName, ", "); p.Name == "" || len(parts) > 1 && parts[0] != p.Name {
		p.Name = strings.Join(parts[:min(2, len(parts))], ", ")
	}
	return p, nil
}

func (o *openServices) route(stops []point) (routeResult, error) {
	coords := make([]string, len(stops))
	for i, p := range stops {
		coords[i] = fmt.Sprintf("%.6f,%.6f", p.Lon, p.Lat)
	}
	u := o.osrm + "/route/v1/driving/" + strings.Join(coords, ";") + "?overview=full&geometries=geojson"
	var res struct {
		Code    string `json:"code"`
		Message string `json:"message"`
		Routes  []struct {
			Distance float64 `json:"distance"`
			Duration float64 `json:"duration"`
			Geometry struct {
				Coordinates [][2]float64 `json:"coordinates"`
			} `json:"geometry"`
		} `json:"routes"`
	}
	if err := getJSON(client, u, &res); err != nil {
		return routeResult{}, err
	}
	if res.Code != "Ok" || len(res.Routes) == 0 {
		return routeResult{}, fmt.Errorf("OSRM nu găsește un traseu: %s %s", res.Code, res.Message)
	}
	r := res.Routes[0]
	pts := make([]point, len(r.Geometry.Coordinates))
	for i, c := range r.Geometry.Coordinates {
		pts[i] = point{c[1], c[0]}
	}
	return routeResult{Points: pts, DistanceKm: r.Distance / 1000, DurationMin: r.Duration / 60}, nil
}

// commandProvider runs another CLI (see the protocol above).
type commandProvider struct{ path string }

func (c *commandProvider) name() string { return "cmd:" + c.path }

func (c *commandProvider) run(v any, args ...string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, c.path, args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg == "" {
			msg = err.Error()
		}
		return fmt.Errorf("%s %s: %s", c.path, args[0], msg)
	}
	if err := json.Unmarshal(stdout.Bytes(), v); err != nil {
		return fmt.Errorf("%s %s: răspuns neașteptat: %w", c.path, args[0], err)
	}
	return nil
}

func (c *commandProvider) geocode(q string) (Place, error) {
	var p Place
	if err := c.run(&p, "geocode", q); err != nil {
		return Place{}, err
	}
	if p.Lat == 0 && p.Lon == 0 {
		return Place{}, fmt.Errorf("%s geocode: fără coordonate pentru %q", c.path, q)
	}
	if p.Name == "" {
		p.Name = q
	}
	return p, nil
}

func (c *commandProvider) route(stops []point) (routeResult, error) {
	args := []string{"route"}
	for _, p := range stops {
		args = append(args, fmt.Sprintf("%.6f,%.6f", p.Lat, p.Lon))
	}
	var res struct {
		DistanceKm  float64      `json:"distanceKm"`
		DurationMin float64      `json:"durationMin"`
		Points      [][2]float64 `json:"points"`
	}
	if err := c.run(&res, args...); err != nil {
		return routeResult{}, err
	}
	if len(res.Points) < 2 {
		return routeResult{}, fmt.Errorf("%s route: traseul nu are puncte", c.path)
	}
	pts := make([]point, len(res.Points))
	for i, p := range res.Points {
		pts[i] = point{p[0], p[1]}
	}
	return routeResult{Points: pts, DistanceKm: res.DistanceKm, DurationMin: res.DurationMin}, nil
}

// geocodeCached resolves a place: coordinates as given, else the cache, else
// the provider.
func geocodeCached(g geocoder, q string, c *Cache, now time.Time) (Place, error) {
	if p, ok := parsePoint(q); ok {
		return Place{Name: fmt.Sprintf("%.5f, %.5f", p.Lat, p.Lon), Lat: p.Lat, Lon: p.Lon}, nil
	}
	key := placeKey(q)
	if p := c.Places[key]; p != nil && now.Sub(p.Fetched) < placeMaxAge {
		return *p, nil
	}
	p, err := g.geocode(q)
	if err != nil {
		return Place{}, err
	}
	p.Fetched = now
	c.Places[key] = &p
	c.dirty = true
	return p, nil
}

const (
	reuseOffKm  = 1.0 // the user is this close to a cached route: still on it
	sameStopKm  = 0.3
	thinPointKm = 0.05
)

// routeCached returns the route from `from` through `via` to `to`. A cached
// route to the same place that passes by `from` is reused from there on: the
// user is driving along it.
func routeCached(r provider, from point, via []point, to point, c *Cache, now time.Time) (routeResult, bool, error) {
	for _, cr := range c.Routes {
		if cr.Provider != r.name() || now.Sub(cr.Fetched) > routeMaxAge || distKm(cr.To, to) > sameStopKm || !sameStops(cr.Via, via) {
			continue
		}
		line := newPolyline(cr.Points)
		if p := line.project(from); p.OffKm <= reuseOffKm && line.lengthKm()-p.AlongKm > 1 {
			rest := line.from(from)
			f := rest.lengthKm() / line.lengthKm()
			return routeResult{Points: rest.pts, DistanceKm: cr.DistanceKm * f, DurationMin: cr.DurationMin * f}, true, nil
		}
	}
	stops := append(append([]point{from}, via...), to)
	res, err := r.route(stops)
	if err != nil {
		return routeResult{}, false, err
	}
	res.Points = thin(res.Points, thinPointKm)
	c.Routes = append(c.Routes, &CachedRoute{
		To: to, Via: via, Points: res.Points, DistanceKm: res.DistanceKm, DurationMin: res.DurationMin,
		Provider: r.name(), Fetched: now,
	})
	c.dirty = true
	return res, false, nil
}

func sameStops(a, b []point) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if distKm(a[i], b[i]) > sameStopKm {
			return false
		}
	}
	return true
}

// thin drops points closer than km to the previous kept one, ends kept.
func thin(pts []point, km float64) []point {
	if len(pts) < 3 {
		return pts
	}
	out := []point{pts[0]}
	for _, p := range pts[1 : len(pts)-1] {
		if distKm(out[len(out)-1], p) >= km {
			out = append(out, p)
		}
	}
	return append(out, pts[len(pts)-1])
}
