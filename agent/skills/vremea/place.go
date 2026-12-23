package main

import (
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// Place queries. A bare locality means the locality itself; the mountain
// above it only when the user says so ("sinaia munte", "Sinaia 1500",
// "cota 2000 sinaia"). ANM names its high stations after the town below plus
// their altitude ("SINAIA 1500", "HOREZU 1550"), so a bare town name must not
// land on them.

type query struct {
	name      string  // the locality, without filler and mountain words
	mountain  bool    // the user asked for the mountain, not the locality
	elevation float64 // metres the user named ("1500", "cota 2000"); 0 if none
}

var (
	fillerWords   = []string{"oras", "orasul", "town", "city", "centru", "centrul", "localitatea", "statiunea", "pe", "la", "in", "din"}
	mountainWords = []string{"munte", "muntele", "munti", "mountain", "cota", "partie", "partia", "partii", "altitudine", "sus", "ski", "schi"}
)

func parseQuery(s string) query {
	// Coordinates are a point, not words ("25.55" is no altitude).
	if _, ok := parsePoint(s); ok {
		return query{name: strings.TrimSpace(s)}
	}
	var q query
	var words []string
	for _, w := range strings.Fields(s) {
		w = strings.Trim(w, ",;.")
		k := normalize(w)
		switch {
		case slices.Contains(mountainWords, k):
			q.mountain = true
		case slices.Contains(fillerWords, k):
		default:
			if m, err := strconv.Atoi(k); err == nil && m >= 500 && m <= 3000 {
				q.mountain, q.elevation = true, float64(m)
				continue
			}
			words = append(words, w)
		}
	}
	q.name = strings.Join(words, " ")
	if q.name == "" {
		q.name = strings.TrimSpace(s)
	}
	return q
}

var altitudeSuffix = regexp.MustCompile(`^(.*\S)\s+(\d{3,4})$`)

// splitAltitude splits a station name like "SINAIA 1500" into "SINAIA" and
// 1500; ok is false for names without an altitude.
func splitAltitude(station string) (base string, alt float64, ok bool) {
	m := altitudeSuffix.FindStringSubmatch(station)
	if m == nil {
		return station, 0, false
	}
	a, _ := strconv.Atoi(m[2])
	return m[1], float64(a), true
}

// pickStation matches q against ANM station names: stations named with an
// altitude only for mountain queries (by the town they are named after), the
// others only for plain ones.
func pickStation(q query, names []string) match {
	var plain, bases []string
	byBase := map[string]string{}
	for _, n := range names {
		if base, _, ok := splitAltitude(n); ok {
			bases = append(bases, base)
			byBase[base] = n
		} else {
			plain = append(plain, n)
		}
	}
	if !q.mountain {
		return matchName(q.name, plain)
	}
	m := matchName(q.name, bases)
	m.exact = byBase[m.exact]
	for i, c := range m.candidates {
		m.candidates[i] = byBase[c]
	}
	return m
}

// mountainStation is the ANM altitude station for a mountain query.
func mountainStation(q query) (anmStation, bool) {
	stations, err := anmStations()
	if err != nil {
		return anmStation{}, false
	}
	names := make([]string, len(stations))
	for i, s := range stations {
		names[i] = string(s.Name)
	}
	m := pickStation(q, names)
	for _, s := range stations {
		if m.exact != "" && string(s.Name) == m.exact {
			return s, true
		}
	}
	return anmStation{}, false
}

// locate resolves q to a point for Open-Meteo. A mountain query uses the ANM
// mountain station's position when there is one, else the locality; an
// altitude the user named becomes the elevation Open-Meteo downscales to.
func locate(q query) (place, error) {
	if here != nil && !q.mountain && normalize(q.name) == normalize(here.city) {
		return here.at, nil
	}
	if p, ok := parsePoint(q.name); ok {
		p.elevation = q.elevation
		return p, nil
	}
	if q.mountain {
		if s, ok := mountainStation(q); ok && (s.lat != 0 || s.lon != 0) {
			p := place{name: string(s.Name), lat: s.lat, lon: s.lon, elevation: q.elevation}
			if base, alt, _ := splitAltitude(p.name); p.elevation == 0 {
				p.elevation = alt
			} else {
				p.name = base + " " + strconv.Itoa(int(p.elevation))
			}
			return p, nil
		}
	}
	p, err := geocode(q.name)
	if err != nil {
		return p, err
	}
	p.elevation = q.elevation
	if q.mountain && q.elevation == 0 {
		p.note = "Nicio stație ANM montană pentru " + q.name + " — date pentru localitate; pentru munte dă altitudinea (ex. „" + q.name + " 2000”)."
	}
	return p, nil
}

// joinNotes joins the non-empty notes into one line.
func joinNotes(notes ...string) string {
	return strings.Join(slices.DeleteFunc(notes, func(s string) bool { return s == "" }), " ")
}
