package main

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

// The user's position, from the Kemiri Assistant apps: they send the device's GPS fix
// with each message and the web app's server writes it, with its place name,
// to $KEMIRI_ASSISTANT_LOCATION_DIR/<session id>.json and latest.json (see carburanti's
// location.go). "aici"/"here", or no place at all, means that fix.

const gpsMaxAge = 3 * time.Hour

type gpsFix struct {
	Lat   float64   `json:"lat"`
	Lon   float64   `json:"lon"`
	At    time.Time `json:"at"`
	Place *struct {
		Name     string `json:"name"`
		Locality string `json:"locality"`
	} `json:"place"`
}

var hereWords = []string{"aici", "here", "unde sunt", "pozitia mea", "locatia mea", "langa mine", "gps", "in jur"}

func isHere(s string) bool {
	return slices.Contains(hereWords, strings.Join(strings.Fields(strings.ToLower(stripDiacritics(s))), " "))
}

// readGPS returns the session's fix, else the latest; nil when there is none
// or it is too old.
func readGPS(now time.Time) *gpsFix {
	dir := os.Getenv("KEMIRI_ASSISTANT_LOCATION_DIR")
	if dir == "" {
		return nil
	}
	names := []string{"latest.json"}
	if id := os.Getenv("PI_SESSION_ID"); id != "" && filepath.Base(id) == id {
		names = append([]string{id + ".json"}, names...)
	}
	for _, name := range names {
		b, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			continue
		}
		var f gpsFix
		// An unreadable, out-of-range or stale fix must not hide a fresh
		// latest.json: skip it and try the next file.
		if json.Unmarshal(b, &f) != nil || math.Abs(f.Lat) > 90 || math.Abs(f.Lon) > 180 || f.At.IsZero() || now.Sub(f.At) > gpsMaxAge {
			continue
		}
		return &f
	}
	return nil
}

// here is the fix a run resolved "here" to: the city argument it became and
// the exact point locate returns for it.
var here *struct {
	city string
	at   place
}

// hereCity turns the fix into a city argument: the locality's name, so ANM's
// stations and city forecasts still match, with the exact point kept for
// Open-Meteo; bare coordinates when the fix has no place name.
func hereCity(f *gpsFix, now time.Time) string {
	p := place{lat: f.Lat, lon: f.Lon, name: fmt.Sprintf("%.4f, %.4f", f.Lat, f.Lon)}
	if age := now.Sub(f.At); age > 15*time.Minute {
		p.note = fmt.Sprintf("Poziția GPS e de acum %d min.", int(age.Minutes()))
	}
	city := strconv.FormatFloat(f.Lat, 'f', 5, 64) + "," + strconv.FormatFloat(f.Lon, 'f', 5, 64)
	if f.Place != nil && f.Place.Locality != "" {
		p.name, city = f.Place.Name+" (GPS)", f.Place.Locality
	}
	here = &struct {
		city string
		at   place
	}{city, p}
	return city
}

// parsePoint reads "45.35,25.55" (lat,lon) as given by the user or the model.
func parsePoint(s string) (place, bool) {
	a, b, ok := strings.Cut(strings.ReplaceAll(s, " ", ""), ",")
	if !ok {
		return place{}, false
	}
	lat, err1 := strconv.ParseFloat(a, 64)
	lon, err2 := strconv.ParseFloat(b, 64)
	if err1 != nil || err2 != nil || math.Abs(lat) > 90 || math.Abs(lon) > 180 {
		return place{}, false
	}
	return place{name: fmt.Sprintf("%.4f, %.4f", lat, lon), lat: lat, lon: lon}, true
}
