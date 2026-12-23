package main

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"time"
)

// The user's position. The Kemiri Assistant web app and Android app send the device's
// GPS fix with each message; the server writes it to
// $KEMIRI_ASSISTANT_LOCATION_DIR/<session id>.json and latest.json. pi gives every
// command its session id as PI_SESSION_ID, so this reads the fix of the device
// that asked, or the latest one from any device.
const (
	gpsWarnAge = 15 * time.Minute // older: used, with its age said
	gpsMaxAge  = 3 * time.Hour    // older: not used
	movingMS   = 5.0              // m/s (18 km/h): moving, heading matters
)

type gpsFix struct {
	Lat      float64   `json:"lat"`
	Lon      float64   `json:"lon"`
	Accuracy *float64  `json:"accuracy,omitempty"` // m
	Heading  *float64  `json:"heading,omitempty"`  // degrees from north
	Speed    *float64  `json:"speed,omitempty"`    // m/s
	At       time.Time `json:"at"`
	Place    *struct {
		Name string `json:"name"`
	} `json:"place,omitempty"` // named by the server (Nominatim)
}

func (f gpsFix) point() point { return point{f.Lat, f.Lon} }

// moving reports the heading when the fix is recent and says the device moves.
func (f gpsFix) moving(now time.Time) (float64, bool) {
	if f.Heading == nil || f.Speed == nil || *f.Speed < movingMS || now.Sub(f.At) > 5*time.Minute {
		return 0, false
	}
	return *f.Heading, true
}

// readGPS returns the session's fix, else the latest; nil when there is none.
func readGPS() (*gpsFix, error) {
	dir := os.Getenv("KEMIRI_ASSISTANT_LOCATION_DIR")
	if dir == "" {
		return nil, nil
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
		if err := json.Unmarshal(b, &f); err != nil || math.Abs(f.Lat) > 90 || math.Abs(f.Lon) > 180 || f.At.IsZero() {
			return nil, fmt.Errorf("poziția GPS din %s nu se poate citi", name)
		}
		return &f, nil
	}
	return nil, nil
}

// origin is where a query starts and how it was found.
type origin struct {
	point
	Label    string   `json:"label"`
	Source   string   `json:"source"`          // gps, place, coords
	Place    string   `json:"place,omitempty"` // gps: where the fix is, when named
	Accuracy *float64 `json:"accuracy,omitempty"`
	AgeMin   *float64 `json:"ageMin,omitempty"`
	Heading  *float64 `json:"heading,omitempty"` // when moving
	fix      *gpsFix
	note     string
}

// locate resolves where the user is: --at coordinates, a place, or the GPS fix.
func locate(at, place string, geo geocoder, c *Cache, now time.Time) (origin, error) {
	switch {
	case at != "":
		p, ok := parsePoint(at)
		if !ok {
			return origin{}, fmt.Errorf("--at vrea „lat,lon”, de ex. 44.4268,26.1025")
		}
		return origin{point: p, Label: fmt.Sprintf("%.5f, %.5f", p.Lat, p.Lon), Source: "coords"}, nil
	case place != "":
		pl, err := geocodeCached(geo, place, c, now)
		if err != nil {
			return origin{}, err
		}
		return origin{point: point{pl.Lat, pl.Lon}, Label: pl.Name, Source: "place"}, nil
	}
	fix, err := readGPS()
	if err != nil {
		return origin{}, err
	}
	if fix == nil {
		return origin{}, fmt.Errorf("nu am poziția GPS a utilizatorului (aplicația nu a trimis-o); întreabă unde se află și dă locul, de ex. `near \"Sinaia\"`")
	}
	age := now.Sub(fix.At)
	if age > gpsMaxAge {
		return origin{}, fmt.Errorf("ultima poziție GPS e de acum %s, prea veche; întreabă unde se află utilizatorul și dă locul", humanAge(age))
	}
	o := origin{point: fix.point(), Label: "poziția ta (GPS)", Source: "gps", Accuracy: fix.Accuracy, fix: fix}
	if fix.Place != nil && fix.Place.Name != "" {
		o.Place = fix.Place.Name
		o.Label = "poziția ta, " + fix.Place.Name + " (GPS)"
	}
	ageMin := math.Round(age.Minutes()*10) / 10
	o.AgeMin = &ageMin
	if age > gpsWarnAge {
		o.note = "Poziția GPS e de acum " + humanAge(age) + "; dacă utilizatorul s-a mutat între timp, rezultatele pot fi pe lângă."
	}
	if h, ok := fix.moving(now); ok {
		o.Heading = &h
	}
	return o, nil
}

func humanAge(d time.Duration) string {
	switch {
	case d < time.Minute:
		return "câteva secunde"
	case d < time.Hour:
		return fmt.Sprintf("%d min", int(d.Minutes()))
	case d < 48*time.Hour:
		return fmt.Sprintf("%d h", int(d.Hours()))
	default:
		return fmt.Sprintf("%d zile", int(d.Hours()/24))
	}
}
