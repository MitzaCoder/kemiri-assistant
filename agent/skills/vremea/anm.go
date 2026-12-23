package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"sync"
)

// ---------------------------------------------------------------------------
// API shapes
// ---------------------------------------------------------------------------

type anmStation struct {
	Name        flexString `json:"nume"`
	Temperature flexString `json:"tempe"`
	Humidity    flexString `json:"umezeala"`
	Wind        flexString `json:"vant"`
	Pressure    flexString `json:"presiunetext"`
	Phenomenon  flexString `json:"fenomen_e"`
	Cloudiness  flexString `json:"nebulozitate"`
	Snow        flexString `json:"zapada"`
	UpdatedAt   flexString `json:"actualizat"`

	lat, lon float64 // from the feature geometry; 0 when missing
}

type anmCity struct {
	Attrs struct {
		Name string `json:"nume"`
	} `json:"@attributes"`
	Emitted  string                `json:"DataPrognozei"`
	Forecast oneOrMany[anmCityDay] `json:"prognoza"`
}

type anmCityDay struct {
	Attrs struct {
		Date string `json:"data"`
	} `json:"@attributes"`
	TMin flexString `json:"temp_min"`
	TMax flexString `json:"temp_max"`
	Desc string     `json:"fenomen_descriere"`
}

// anmAlert keeps the raw ANM object for --json output and decodes the
// attributes the text renderer needs.
type anmAlert struct {
	Attrs struct {
		Type      string `json:"numeTipMesaj"`
		Color     string `json:"numeCuloare"`
		Phenomena string `json:"fenomeneVizate"`
		Zone      string `json:"zonaAfectata"`
		Interval  string `json:"intervalul"`
		From      string `json:"dataAparitiei"`
		Until     string `json:"dataExpirarii"`
		Message   string `json:"mesaj"` // the full warning as HTML; see details()
	}
	raw json.RawMessage
}

func (a *anmAlert) UnmarshalJSON(b []byte) error {
	var v struct {
		Attrs json.RawMessage `json:"@attributes"`
	}
	if err := json.Unmarshal(b, &v); err != nil {
		return err
	}
	if len(v.Attrs) > 0 {
		if err := json.Unmarshal(v.Attrs, &a.Attrs); err != nil {
			return err
		}
	}
	a.raw = append(json.RawMessage(nil), b...)
	return nil
}

func (a anmAlert) MarshalJSON() ([]byte, error) { return a.raw, nil }

// ---------------------------------------------------------------------------
// Fetchers (each endpoint is fetched at most once per run)
// ---------------------------------------------------------------------------

var anmStations = sync.OnceValues(func() ([]anmStation, error) {
	var d struct {
		Features []struct {
			Geometry struct {
				Coordinates []flexString `json:"coordinates"`
			} `json:"geometry"`
			Properties anmStation `json:"properties"`
		} `json:"features"`
	}
	if err := fetchJSON(anmBase+"/starea-vremii", &d); err != nil {
		return nil, err
	}
	out := make([]anmStation, len(d.Features))
	for i, f := range d.Features {
		out[i] = f.Properties
		if c := f.Geometry.Coordinates; len(c) == 2 && c[0].num() != nil && c[1].num() != nil {
			out[i].lat, out[i].lon = mercatorToLatLon(*c[0].num(), *c[1].num())
		}
	}
	return out, nil
})

var anmCities = sync.OnceValues(func() ([]anmCity, error) {
	var d struct {
		Country struct {
			Cities oneOrMany[anmCity] `json:"localitate"`
		} `json:"tara"`
	}
	if err := fetchJSON(anmBase+"/prognoza-orase", &d); err != nil {
		return nil, err
	}
	return d.Country.Cities, nil
})

// mercatorToLatLon converts Web Mercator (EPSG:3857) metres, which ANM uses
// for station positions, to WGS84 degrees.
func mercatorToLatLon(x, y float64) (lat, lon float64) {
	const r = 6378137.0
	lon = x / r * 180 / math.Pi
	lat = (2*math.Atan(math.Exp(y/r)) - math.Pi/2) * 180 / math.Pi
	return lat, lon
}

// fetchAnmAlerts reads an alerts endpoint. ANM answers "Nu exista date" (a
// bare JSON string) when nothing is in effect.
func fetchAnmAlerts(endpoint string) ([]anmAlert, error) {
	body, err := httpGet(anmBase + endpoint)
	if err != nil {
		return nil, err
	}
	body = bytes.TrimSpace(body)
	if len(body) == 0 || body[0] != '{' || strings.Contains(strings.ToLower(string(body)), "nu exista date") {
		return []anmAlert{}, nil
	}
	var d struct {
		Alerts oneOrMany[anmAlert] `json:"avertizare"`
	}
	if err := json.Unmarshal(body, &d); err != nil {
		return nil, fmt.Errorf("răspuns neașteptat: %w", err)
	}
	if d.Alerts == nil {
		return []anmAlert{}, nil
	}
	return d.Alerts, nil
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

type anmNow struct {
	Source      string   `json:"source"`
	SourceURL   string   `json:"source_url"`
	Place       string   `json:"place"`
	Station     string   `json:"station"`
	Lat         float64  `json:"lat,omitempty"`
	Lon         float64  `json:"lon,omitempty"`
	ObservedAt  string   `json:"observed_at"`
	Temperature *float64 `json:"temperature_c"`
	Humidity    *float64 `json:"humidity_pct"`
	Wind        string   `json:"wind"`
	Pressure    string   `json:"pressure"`
	Phenomenon  string   `json:"phenomenon"`
	Cloudiness  string   `json:"cloudiness"`
	Snow        string   `json:"snow"`
	Note        string   `json:"note"`

	elevation float64 // from an altitude station's name, for widgets
}

// anmNowFor returns current conditions from the best-matching ANM station, or
// nil when no station matches q.
func anmNowFor(q query) (*anmNow, error) {
	stations, err := anmStations()
	if err != nil {
		return nil, err
	}
	names := make([]string, len(stations))
	for i, s := range stations {
		names[i] = string(s.Name)
	}
	m := pickStation(q, names)
	for _, s := range stations {
		if m.exact == "" || string(s.Name) != m.exact {
			continue
		}
		r := &anmNow{
			Source:      "ANM (starea-vremii)",
			SourceURL:   anmBase + "/starea-vremii",
			Place:       m.exact,
			Station:     m.exact,
			Lat:         s.lat,
			Lon:         s.lon,
			ObservedAt:  s.UpdatedAt.clean(),
			Temperature: s.Temperature.num(),
			Humidity:    s.Humidity.num(),
			Wind:        s.Wind.clean(),
			Pressure:    s.Pressure.clean(),
			Phenomenon:  s.Phenomenon.clean(),
			Cloudiness:  s.Cloudiness.clean(),
			Snow:        s.Snow.clean(),
		}
		if len(m.candidates) > 1 {
			r.Note = "Stații potrivite: " + strings.Join(m.candidates, ", ") + " — am folosit " + m.exact + "."
		}
		if _, alt, ok := splitAltitude(m.exact); ok {
			r.elevation = alt
			r.Note = joinNotes(r.Note, fmt.Sprintf("Stație montană (~%d m), nu localitatea de jos.", int(alt)))
		}
		return r, nil
	}
	return nil, nil
}

type anmForecast struct {
	Source    string        `json:"source"`
	SourceURL string        `json:"source_url"`
	Place     string        `json:"place"`
	Emitted   string        `json:"emitted"`
	MaxDays   int           `json:"max_days"`
	Days      []anmDayEntry `json:"days"`
	Note      string        `json:"note"`
}

type anmDayEntry struct {
	Date string   `json:"date"`
	TMin *float64 `json:"tmin"`
	TMax *float64 `json:"tmax"`
	Desc string   `json:"desc"`
}

// anmForecastFor returns the official forecast for q, or nil when q is not
// one of the ~10 cities ANM publishes forecasts for, or asks for a mountain.
func anmForecastFor(q query, days int) (*anmForecast, error) {
	if q.mountain {
		return nil, nil
	}
	cities, err := anmCities()
	if err != nil {
		return nil, err
	}
	names := make([]string, len(cities))
	for i, c := range cities {
		names[i] = c.Attrs.Name
	}
	m := matchName(q.name, names)
	for _, c := range cities {
		if m.exact == "" || c.Attrs.Name != m.exact {
			continue
		}
		r := &anmForecast{
			Source:    "ANM (prognoză oficială)",
			SourceURL: anmBase + "/prognoza-orase",
			Place:     m.exact,
			Emitted:   c.Emitted,
			MaxDays:   len(c.Forecast),
			Days:      []anmDayEntry{},
		}
		for _, d := range c.Forecast[:min(days, len(c.Forecast))] {
			r.Days = append(r.Days, anmDayEntry{
				Date: d.Attrs.Date,
				TMin: d.TMin.num(),
				TMax: d.TMax.num(),
				Desc: d.Desc,
			})
		}
		if len(m.candidates) > 1 {
			r.Note = "Potriviri posibile: " + strings.Join(m.candidates, ", ") + " — am folosit " + m.exact + "."
		}
		return r, nil
	}
	return nil, nil
}

type alertsReport struct {
	General    []anmAlert        `json:"anm_general"`
	Nowcasting []anmAlert        `json:"anm_nowcasting"`
	Errors     []string          `json:"anm_errors"`
	Meteoalarm *meteoalarmReport `json:"meteoalarm"`
	SourceURL  string            `json:"source_url"`
}

// buildAlerts never fails: endpoint errors are reported inside the result.
func buildAlerts(withMeteoalarm bool) *alertsReport {
	r := &alertsReport{Errors: []string{}, SourceURL: anmBase + "/avertizari-generale"}
	var err error
	if r.General, err = fetchAnmAlerts("/avertizari-generale"); err != nil {
		r.General = []anmAlert{}
		r.Errors = append(r.Errors, "ANM (avertizări generale) indisponibil: "+err.Error())
	}
	if r.Nowcasting, err = fetchAnmAlerts("/avertizari-nowcasting"); err != nil {
		r.Nowcasting = []anmAlert{}
		r.Errors = append(r.Errors, "ANM (nowcasting) indisponibil: "+err.Error())
	}
	if withMeteoalarm {
		r.Meteoalarm = buildMeteoalarm()
	}
	return r
}

type citiesReport struct {
	ForecastCities []string `json:"anm_forecast_cities"`
	Stations       []string `json:"anm_stations"`
	Errors         []string `json:"errors"`
}

func buildCities(search string) *citiesReport {
	r := &citiesReport{ForecastCities: []string{}, Stations: []string{}, Errors: []string{}}
	q := normalize(search)
	keep := func(name string) bool { return q == "" || strings.Contains(normalize(name), q) }

	if cities, err := anmCities(); err != nil {
		r.Errors = append(r.Errors, "ANM prognoza-orase: "+err.Error())
	} else {
		for _, c := range cities {
			if keep(c.Attrs.Name) {
				r.ForecastCities = append(r.ForecastCities, c.Attrs.Name)
			}
		}
	}
	if stations, err := anmStations(); err != nil {
		r.Errors = append(r.Errors, "ANM starea-vremii: "+err.Error())
	} else {
		for _, s := range stations {
			if keep(string(s.Name)) {
				r.Stations = append(r.Stations, string(s.Name))
			}
		}
	}
	return r
}
