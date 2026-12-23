package main

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func writeFix(t *testing.T, dir, name string, at time.Time, withPlace bool) {
	t.Helper()
	placeJSON := ""
	if withPlace {
		placeJSON = `,"place":{"name":"Stejari, Plaiul Nou","locality":"Plaiul Nou","county":"Ilfov"}`
	}
	body := fmt.Sprintf(`{"lat":44.5123,"lon":26.2345,"accuracy":12,"at":%q%s}`, at.UTC().Format(time.RFC3339), placeJSON)
	if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestHere(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("KEMIRI_ASSISTANT_LOCATION_DIR", dir)
	t.Setenv("PI_SESSION_ID", "s1")
	t.Setenv("VREMEA_CITY", "")
	t.Cleanup(func() { here = nil })

	// No fix: the default city, and "aici" is an error to pass on.
	if o, err := parseArgs([]string{"now"}); err != nil || o.city != defaultCity {
		t.Fatalf("no fix: %q %v", o.city, err)
	}
	if _, err := parseArgs([]string{"now", "aici"}); err == nil {
		t.Fatal(`"aici" without a fix should fail`)
	}

	// A fix with a place: the locality for ANM, the exact point for Open-Meteo.
	writeFix(t, dir, "s1.json", time.Now().Add(-time.Minute), true)
	for _, args := range [][]string{{"now"}, {"hourly", "aici"}, {"uv", "lângă", "mine"}} {
		o, err := parseArgs(args)
		if err != nil || o.city != "Plaiul Nou" {
			t.Fatalf("%v: city %q, %v", args, o.city, err)
		}
	}
	p, err := locate(parseQuery("Plaiul Nou"))
	if err != nil || p.lat != 44.5123 || p.lon != 26.2345 || p.name != "Stejari, Plaiul Nou (GPS)" {
		t.Fatalf("locate here = %+v, %v", p, err)
	}
	// A place the user names wins over the fix.
	if o, _ := parseArgs([]string{"now", "sinaia"}); o.city != "sinaia" {
		t.Fatalf("named place: %q", o.city)
	}

	// Without a place name, the coordinates themselves.
	writeFix(t, dir, "s1.json", time.Now().Add(-30*time.Minute), false)
	o, _ := parseArgs([]string{"now"})
	p, err = locate(parseQuery(o.city))
	if err != nil || p.lat != 44.5123 || p.note == "" {
		t.Fatalf("coordinates: %q → %+v, %v (a 30-minute-old fix says its age)", o.city, p, err)
	}

	// Too old: not used.
	writeFix(t, dir, "s1.json", time.Now().Add(-4*time.Hour), true)
	if o, _ := parseArgs([]string{"now"}); o.city != defaultCity {
		t.Fatalf("stale fix used: %q", o.city)
	}
}

func TestReadGPSSkipsBadSessionFix(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("KEMIRI_ASSISTANT_LOCATION_DIR", dir)
	t.Setenv("PI_SESSION_ID", "s1")

	// latest.json from another device is fresh.
	writeFix(t, dir, "latest.json", time.Now().Add(-time.Minute), true)

	// A session fix with coordinates out of range is skipped, not returned.
	at := time.Now().UTC().Format(time.RFC3339)
	body := fmt.Sprintf(`{"lat":999,"lon":26.2345,"at":%q}`, at)
	if err := os.WriteFile(filepath.Join(dir, "s1.json"), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	if f := readGPS(time.Now()); f == nil || f.Lat != 44.5123 {
		t.Fatalf("out-of-range session fix hid latest.json: %+v", f)
	}

	// A stale session fix falls through to the fresh latest.json too.
	writeFix(t, dir, "s1.json", time.Now().Add(-4*time.Hour), true)
	if f := readGPS(time.Now()); f == nil || f.Lat != 44.5123 {
		t.Fatalf("stale session fix hid latest.json: %+v", f)
	}
}

func TestCoordinates(t *testing.T) {
	p, err := locate(parseQuery("45.35, 25.55"))
	if err != nil || p.lat != 45.35 || p.lon != 25.55 {
		t.Fatalf("locate coords = %+v, %v", p, err)
	}
	if _, ok := parsePoint("sinaia"); ok {
		t.Fatal("a name is not a point")
	}
}
