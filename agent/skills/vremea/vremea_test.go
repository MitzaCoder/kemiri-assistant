package main

import (
	"bytes"
	"encoding/json"
	"os"
	"slices"
	"strings"
	"testing"
)

func TestNormalize(t *testing.T) {
	for in, want := range map[string]string{
		"Timișoara":         "timisoara",
		"Timişoara":         "timisoara", // cedilla variant
		"Cluj-Napoca":       "clujnapoca",
		"Rm. Vâlcea":        "rmvalcea",
		"PLAIUL NOU (Vest)": "plaiulnouvest",
	} {
		if got := normalize(in); got != want {
			t.Errorf("normalize(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestMatchName(t *testing.T) {
	stations := []string{"PLAIUL NOU NORD", "PLAIUL NOU SUD", "PLAIUL NOU VEST", "SINAIA 1500", "IASI"}
	tests := []struct {
		target, exact string
		candidates    []string
	}{
		{"iasi", "IASI", nil},
		{"sinaia", "SINAIA 1500", nil},
		{"plaiul", "PLAIUL NOU NORD", []string{"PLAIUL NOU NORD", "PLAIUL NOU SUD", "PLAIUL NOU VEST"}},
		{"sud", "PLAIUL NOU SUD", nil},
		{"zzz", "", nil},
		{"", "", nil},
	}
	for _, tt := range tests {
		m := matchName(tt.target, stations)
		if m.exact != tt.exact || !slices.Equal(m.candidates, tt.candidates) {
			t.Errorf("matchName(%q) = %+v, want %q %v", tt.target, m, tt.exact, tt.candidates)
		}
	}
}

func TestFormatting(t *testing.T) {
	five, half := 5.0, -2.25
	for _, tt := range []struct{ got, want string }{
		{fmtNum(&five), "5"},
		{fmtNum(&half), "-2.2"},
		{fmtNum(nil), "?"},
		{fmtDate("2026-09-24"), "24/09"},
		{roWeekday("2026-09-24"), "joi"},
		{roWeekday("2026-09-27"), "duminică"},
		{isoHM("2026-09-24T13:45"), "13:45"},
		{levelIcon("Cod Roșu"), "🔴"},
		{descEmoji("Înnorat, ploaie slabă"), "🌧️"},
	} {
		if tt.got != tt.want {
			t.Errorf("got %q, want %q", tt.got, tt.want)
		}
	}
}

func TestFlexDecoding(t *testing.T) {
	var s struct {
		Temp flexString            `json:"tempe"`
		Hum  flexString            `json:"umezeala"`
		Snow flexString            `json:"zapada"`
		One  oneOrMany[flexString] `json:"one"`
		Many oneOrMany[flexString] `json:"many"`
	}
	in := `{"tempe":"9.9","umezeala":82,"zapada":"indisponibil","one":"a","many":["a","b"]}`
	if err := json.Unmarshal([]byte(in), &s); err != nil {
		t.Fatal(err)
	}
	if *s.Temp.num() != 9.9 || *s.Hum.num() != 82 || s.Snow.num() != nil {
		t.Errorf("numbers decoded wrong: %+v", s)
	}
	if len(s.One) != 1 || len(s.Many) != 2 {
		t.Errorf("oneOrMany decoded wrong: %+v", s)
	}
}

func TestAnmAlertRoundTrip(t *testing.T) {
	in := `{"@attributes":{"numeTipMesaj":"Avertizare","numeCuloare":"Cod galben","extra":"kept"},"mesaj":"<p>x</p>"}`
	var a anmAlert
	if err := json.Unmarshal([]byte(in), &a); err != nil {
		t.Fatal(err)
	}
	if a.Attrs.Type != "Avertizare" || a.Attrs.Color != "Cod galben" {
		t.Errorf("attrs = %+v", a.Attrs)
	}
	var out bytes.Buffer
	enc := json.NewEncoder(&out)
	enc.SetEscapeHTML(false) // as writeJSON does
	if err := enc.Encode(a); err != nil {
		t.Fatal(err)
	}
	if got := strings.TrimSpace(out.String()); got != in {
		t.Errorf("raw not preserved: %s", got)
	}
}

func TestAwarenessLevel(t *testing.T) {
	for _, tt := range []struct {
		title, event string
		want         int
	}{
		{"Orange Thunderstorm Warning issued for Romania - Cluj", "heavy thunderstorms", 3},
		{"Yellow Wind Warning issued for Romania - Sibiu", "wind", 2},
		{"Red Rain Warning issued for Romania - Arad", "rain", 4},
		{"Green Warning", "", 1},
		{"", "awareness_level=3; orange; Moderate, awareness_type=1; Wind", 3},
	} {
		if got := awarenessLevel(tt.title, tt.event); got != tt.want {
			t.Errorf("awarenessLevel(%q, %q) = %d, want %d", tt.title, tt.event, got, tt.want)
		}
	}
}

func TestParseArgs(t *testing.T) {
	t.Setenv("VREMEA_CITY", "")
	o, err := parseArgs([]string{"forecast", "iasi", "--days=7", "--json"})
	if err != nil || o.command != "forecast" || o.city != "iasi" || o.days != 7 || !o.asJSON {
		t.Errorf("parseArgs = %+v, %v", o, err)
	}
	o, err = parseArgs(nil)
	if err != nil || o.command != "overview" || o.city != defaultCity || o.days != 3 {
		t.Errorf("defaults = %+v, %v", o, err)
	}
	if _, err := parseArgs([]string{"bogus"}); err == nil {
		t.Error("unknown command accepted")
	}
	if _, err := parseArgs([]string{"--days", "x"}); err == nil {
		t.Error("invalid --days accepted")
	}
	o, err = parseArgs([]string{"hourly", "sinaia", "oras", "--hours", "12"})
	if err != nil || o.command != "hourly" || o.city != "sinaia oras" || o.hours != 12 {
		t.Errorf("hourly = %+v, %v", o, err)
	}
	o, err = parseArgs([]string{"hourly", "sinaia", "--days=2"})
	if err != nil || o.hours != 48 {
		t.Errorf("hourly --days = %+v, %v", o, err)
	}
}

func TestParseQuery(t *testing.T) {
	for in, want := range map[string]query{
		"sinaia":            {name: "sinaia"},
		"Sinaia oraș":       {name: "Sinaia"},
		"orașul Sinaia":     {name: "Sinaia"},
		"Cluj-Napoca":       {name: "Cluj-Napoca"},
		"Piatra Neamț":      {name: "Piatra Neamț"},
		"sinaia munte":      {name: "sinaia", mountain: true},
		"sus pe munte":      {name: "sus pe munte", mountain: true},
		"Sinaia 1500":       {name: "Sinaia", mountain: true, elevation: 1500},
		"sinaia, cota 2000": {name: "sinaia", mountain: true, elevation: 2000},
		"pârtia din Sinaia": {name: "Sinaia", mountain: true},
	} {
		if got := parseQuery(in); got != want {
			t.Errorf("parseQuery(%q) = %+v, want %+v", in, got, want)
		}
	}
}

func TestPickStation(t *testing.T) {
	stations := []string{"SINAIA 1500", "HOREZU 1550", "VLADEASA 1800", "PREDEAL", "PLAIUL NOU VEST"}
	for _, tt := range []struct{ query, want string }{
		{"sinaia", ""}, // the town, not the 1500 m station
		{"Sinaia oraș", ""},
		{"horezu", ""},
		{"predeal", "PREDEAL"},
		{"vest", "PLAIUL NOU VEST"},
		{"sinaia munte", "SINAIA 1500"},
		{"Sinaia 1500", "SINAIA 1500"},
		{"sinaia cota 2000", "SINAIA 1500"},
		{"vladeasa 1800", "VLADEASA 1800"},
		{"predeal munte", ""}, // no mountain station there
	} {
		if got := pickStation(parseQuery(tt.query), stations).exact; got != tt.want {
			t.Errorf("pickStation(%q) = %q, want %q", tt.query, got, tt.want)
		}
	}
}

func TestParseMeteoalarm(t *testing.T) {
	feed := `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:cap="urn:oasis:names:tc:emergency:cap:1.2">
  <entry>
    <cap:areaDesc>Kreis Cuxhaven - Küste</cap:areaDesc>
    <cap:event>heavy thunderstorms with gale- or storm-force gusts and heavy rain</cap:event>
    <cap:expires>2026-09-23T18:00:00+00:00</cap:expires>
    <cap:onset>2026-09-23T10:00:00+00:00</cap:onset>
    <cap:severity>Severe</cap:severity>
    <cap:identifier>2.49.0.1.276.0.DWD.PVW.1</cap:identifier>
    <title>Orange Thunderstorm Warning issued for Germany - Kreis Cuxhaven - Küste</title>
  </entry>
  <entry>
    <cap:areaDesc>Somewhere</cap:areaDesc>
    <cap:event>minor</cap:event>
    <title>Green Warning issued for Germany - Somewhere</title>
  </entry>
</feed>`
	r := parseMeteoalarm([]byte(feed))
	if r.Error != "" || r.Counts != (alertCounts{Orange: 1}) || len(r.Entries) != 1 {
		t.Fatalf("report = %+v", r)
	}
	e := r.Entries[0]
	if e.Level != 3 || e.Severity != "Severe" || !slices.Equal(e.Areas, []string{"Kreis Cuxhaven - Küste"}) || e.Onset[:10] != "2026-09-23" {
		t.Errorf("entry = %+v", e)
	}
}

func TestSkyCodes(t *testing.T) {
	for in, want := range map[string]string{
		"Variabil / temporar noros":     skyPartly,
		"Noros":                         skyCloudy,
		"Înnorat, ploaie slabă":         skyRain,
		"cer partial noros":             skyPartly,
		"cer acoperit":                  skyOvercast,
		"cer invizibil":                 skyFog,
		"ceata cu depunere de chiciura": skyFog,
		"aversa ploaie":                 skyShowers,
		"lapovita":                      skySleet,
		"Averse de ninsoare":            skySnow,
		"Ploi, descărcări electrice":    skyStorm,
		"Cer senin":                     skyClear,
		"indisponibil":                  "",
	} {
		if got := textSky(in); got != want {
			t.Errorf("textSky(%q) = %q, want %q", in, got, want)
		}
	}
	for code, want := range map[int]string{0: skyClear, 2: skyPartly, 3: skyOvercast, 63: skyRain, 81: skyShowers, 75: skySnow, 96: skyStorm, 42: ""} {
		if got := wmoSky(code); got != want {
			t.Errorf("wmoSky(%d) = %q, want %q", code, got, want)
		}
	}
	if got := wmoText(2); got != "Parțial noros" {
		t.Errorf("wmoText(2) = %q", got)
	}
}

func TestAnmStationParsing(t *testing.T) {
	kmh, from, ok := parseAnmWind("1.9 m/s, directia : VNV")
	if !ok || *round1(kmh) != 6.8 || from == nil || *from != 292.5 {
		t.Errorf("parseAnmWind = %v %v %v", kmh, from, ok)
	}
	if _, from, ok := parseAnmWind("0.0 m/s, directia : calm"); !ok || from != nil {
		t.Errorf("calm wind: from=%v ok=%v", from, ok)
	}
	if _, _, ok := parseAnmWind("indisponibil"); ok {
		t.Error("parsed an unavailable wind")
	}
	if p, trend := parseAnmPressure("1009.2 mb, in crestere"); p == nil || *p != 1009.2 || trend != "up" {
		t.Errorf("parseAnmPressure = %v %q", p, trend)
	}
	if _, trend := parseAnmPressure("987.3 mb, stationara"); trend != "steady" {
		t.Errorf("steady trend = %q", trend)
	}
	if got := anmTimeISO("24-09-2026 ora 03:00"); got != "2026-09-24T03:00" {
		t.Errorf("anmTimeISO = %q", got)
	}
	// Adamclisi, as ANM publishes it.
	lat, lon := mercatorToLatLon(3113115.07, 5479112.02)
	if lat < 44.0 || lat > 44.2 || lon < 27.9 || lon > 28.0 {
		t.Errorf("mercatorToLatLon = %v, %v", lat, lon)
	}
}

func TestAlertDetails(t *testing.T) {
	in := `{"@attributes":{"numeTipMesaj":"Informare meteorologică","numeCuloare":"",
		"fenomeneVizate":"conform textului;","zonaAfectata":"conform textului;","intervalul":"conform textului;",
		"mesaj":"<p align=\"center\"><strong>INFORMARE METEOROLOGICĂ</strong></p>\r\n<p><strong>Interval de valabilitate: 21 septembrie, ora 10 &ndash; 24 septembrie, ora 10<br />Fenomene vizate: intensificări ale v&acirc;ntului,<br /> ploi moderate cantitativ;<br />Zone afectate: conform textului</strong></p>\r\n<p>&nbsp; Temporar v&acirc;ntul va avea intensificări.<br />Valorile termice vor scădea.</p>"}}`
	var a anmAlert
	if err := json.Unmarshal([]byte(in), &a); err != nil {
		t.Fatal(err)
	}
	d := a.details()
	if d.Interval != "21 septembrie, ora 10 – 24 septembrie, ora 10" ||
		d.Phenomena != "intensificări ale vântului, ploi moderate cantitativ" ||
		d.Zone != "conform textului" {
		t.Errorf("details = %+v", d)
	}
	if want := []string{"Temporar vântul va avea intensificări. Valorile termice vor scădea."}; !slices.Equal(d.Body, want) {
		t.Errorf("body = %q", d.Body)
	}
	if got := alertItems([]anmAlert{a})[0].Level; got != "info" {
		t.Errorf("level = %q", got)
	}
}

func TestWidgetLines(t *testing.T) {
	five, twelve := 5.0, 12.0
	r := &anmForecast{Place: "Iasi", Days: []anmDayEntry{{Date: "2026-09-24", TMin: &five, TMax: &twelve, Desc: "Noros"}}}

	var out, widgets bytes.Buffer
	widgetOut = &widgets
	t.Cleanup(func() { widgetOut = os.Stderr })

	t.Setenv("KEMIRI_ASSISTANT_WIDGETS", "")
	if err := emit(&out, r, false); err != nil || widgets.Len() > 0 {
		t.Fatalf("widget emitted without KEMIRI_ASSISTANT_WIDGETS: %q", widgets.String())
	}

	t.Setenv("KEMIRI_ASSISTANT_WIDGETS", "1")
	if err := emit(&out, r, true); err != nil || widgets.Len() > 0 {
		t.Fatalf("widget emitted with --json: %q", widgets.String())
	}

	out.Reset()
	if err := emit(&out, r, false); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(out.String(), widgetPrefix) {
		t.Errorf("widget line on stdout: %q", out.String())
	}
	line, ok := strings.CutPrefix(strings.TrimSpace(widgets.String()), widgetPrefix)
	if !ok {
		t.Fatalf("no widget line: %q", widgets.String())
	}
	var card forecastCard
	if err := json.Unmarshal([]byte(line), &card); err != nil {
		t.Fatal(err)
	}
	if card.Type != "weather.forecast" || card.Source != "anm" || len(card.Days) != 1 || card.Days[0].Sky != skyCloudy {
		t.Errorf("card = %+v", card)
	}
}
