package main

import (
	"fmt"
	"net/url"
	"strconv"
	"strings"
)

// Open-Meteo: free model data (1–11 km grid) for any locality, used as the
// fallback for ANM and for UV/comfort, which ANM does not publish.

type place struct {
	name      string
	lat, lon  float64
	elevation float64 // metres to downscale to; 0 = Open-Meteo's terrain model
	note      string  // caveat about how the place was resolved
}

// geocode resolves query, preferring the most populous Romanian locality.
func geocode(query string) (place, error) {
	var d struct {
		Results []struct {
			Name        string   `json:"name"`
			Latitude    float64  `json:"latitude"`
			Longitude   float64  `json:"longitude"`
			CountryCode string   `json:"country_code"`
			FeatureCode string   `json:"feature_code"`
			Population  *float64 `json:"population"`
		} `json:"results"`
	}
	q := url.Values{"name": {query}, "count": {"10"}, "language": {"ro"}, "format": {"json"}}
	if err := fetchJSON(omGeoAPI+"?"+q.Encode(), &d); err != nil {
		return place{}, err
	}
	if len(d.Results) == 0 {
		return place{}, fmt.Errorf("geocoding nu a găsit locația: %s", query)
	}
	best, bestPop := 0, -2.0 // -2: nothing picked yet; -1: picked, population unknown
	for i, r := range d.Results {
		if r.CountryCode != "RO" || !strings.HasPrefix(r.FeatureCode, "PPL") {
			continue
		}
		pop := -1.0
		if r.Population != nil {
			pop = *r.Population
		}
		if bestPop == -2 || pop > bestPop {
			best, bestPop = i, pop
		}
	}
	r := d.Results[best]
	return place{name: r.Name, lat: r.Latitude, lon: r.Longitude}, nil
}

func forecastURL(p place, params url.Values) string {
	params.Set("latitude", strconv.FormatFloat(p.lat, 'f', -1, 64))
	params.Set("longitude", strconv.FormatFloat(p.lon, 'f', -1, 64))
	// The place's own zone: Open-Meteo returns its wall-clock times as they are
	// shown, so a forecast read in Bucharest or Lisbon carries the right hours.
	params.Set("timezone", "auto")
	if p.elevation > 0 {
		params.Set("elevation", strconv.FormatFloat(p.elevation, 'f', 0, 64))
	}
	return omForecastAPI + "?" + params.Encode()
}

// ---------------------------------------------------------------------------
// now / forecast (ANM first, Open-Meteo fallback)
// ---------------------------------------------------------------------------

type omNow struct {
	Source      string  `json:"source"`
	SourceURL   string  `json:"source_url"`
	Place       string  `json:"place"`
	Lat         float64 `json:"lat"`
	Lon         float64 `json:"lon"`
	Elevation   float64 `json:"elevation_m"`
	Temperature float64 `json:"temperature_c"`
	Humidity    float64 `json:"humidity_pct"`
	WindKmh     float64 `json:"wind_kmh"`
	Weather     string  `json:"weather"`
	Note        string  `json:"note"`

	code int // WMO weather code, for widgets
}

func buildNow(city string) (report, error) {
	q := parseQuery(city)
	var note string
	switch r, err := anmNowFor(q); {
	case err != nil:
		note = fmt.Sprintf("ANM (stații) indisponibil (%v) — folosesc Open-Meteo.", err)
	case r != nil:
		return r, nil
	}

	p, err := locate(q)
	if err != nil {
		// A mountain known only by its station ("vladeasa" → VLADEASA 1800).
		if r, _ := anmNowFor(query{name: q.name, mountain: true}); r != nil {
			return r, nil
		}
		return nil, err
	}
	var d struct {
		Elevation float64 `json:"elevation"`
		Current   struct {
			Temperature float64 `json:"temperature_2m"`
			Humidity    float64 `json:"relative_humidity_2m"`
			Wind        float64 `json:"wind_speed_10m"`
			WeatherCode int     `json:"weather_code"`
		} `json:"current"`
	}
	u := forecastURL(p, url.Values{"current": {"temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code"}})
	if err := fetchJSON(u, &d); err != nil {
		return nil, err
	}
	return &omNow{
		Source:      "Open-Meteo (fallback; date numerice globale, rezoluție 1–11 km)",
		SourceURL:   omForecastAPI,
		Place:       p.name,
		Lat:         p.lat,
		Lon:         p.lon,
		Elevation:   d.Elevation,
		Temperature: d.Current.Temperature,
		Humidity:    d.Current.Humidity,
		WindKmh:     d.Current.Wind,
		Weather:     wmo(d.Current.WeatherCode),
		Note:        joinNotes(note, p.note),
		code:        d.Current.WeatherCode,
	}, nil
}

type omForecast struct {
	Source    string       `json:"source"`
	SourceURL string       `json:"source_url"`
	Place     string       `json:"place"`
	Lat       float64      `json:"lat"`
	Lon       float64      `json:"lon"`
	Elevation float64      `json:"elevation_m"`
	Days      []omDayEntry `json:"days"`
	Note      string       `json:"note"`
}

type omDayEntry struct {
	Date       string   `json:"date"`
	TMin       *float64 `json:"tmin"`
	TMax       *float64 `json:"tmax"`
	Code       *int     `json:"code"`
	PrecipProb *float64 `json:"precip_prob"`
}

func buildForecast(city string, days int) (report, error) {
	q := parseQuery(city)
	var note string
	switch r, err := anmForecastFor(q, days); {
	case err != nil:
		note = fmt.Sprintf("ANM (prognoză) indisponibil (%v) — folosesc Open-Meteo.", err)
	case r != nil:
		return r, nil
	}

	p, err := locate(q)
	if err != nil {
		return nil, err
	}
	n := min(days, 16)
	var d struct {
		Elevation float64 `json:"elevation"`
		Daily     struct {
			Time       []string   `json:"time"`
			TMax       []*float64 `json:"temperature_2m_max"`
			TMin       []*float64 `json:"temperature_2m_min"`
			Code       []*int     `json:"weather_code"`
			PrecipProb []*float64 `json:"precipitation_probability_max"`
		} `json:"daily"`
	}
	u := forecastURL(p, url.Values{
		"daily":         {"temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max"},
		"forecast_days": {strconv.Itoa(n)},
	})
	if err := fetchJSON(u, &d); err != nil {
		return nil, err
	}
	at := func(s []*float64, i int) *float64 {
		if i < len(s) {
			return s[i]
		}
		return nil
	}
	r := &omForecast{
		Source:    "Open-Meteo",
		SourceURL: omForecastAPI,
		Place:     p.name,
		Lat:       p.lat,
		Lon:       p.lon,
		Elevation: d.Elevation,
		Days:      []omDayEntry{},
		Note:      joinNotes(note, p.note),
	}
	for i, date := range d.Daily.Time[:min(n, len(d.Daily.Time))] {
		day := omDayEntry{
			Date:       date,
			TMin:       at(d.Daily.TMin, i),
			TMax:       at(d.Daily.TMax, i),
			PrecipProb: at(d.Daily.PrecipProb, i),
		}
		if i < len(d.Daily.Code) {
			day.Code = d.Daily.Code[i]
		}
		r.Days = append(r.Days, day)
	}
	if note == "" {
		r.Note = joinNotes("Date numerice globale (nu prognoza oficială ANM).", p.note)
	}
	return r, nil
}

// ---------------------------------------------------------------------------
// hourly (Open-Meteo; ANM publishes no hourly forecast)
// ---------------------------------------------------------------------------

const maxHours = 168

type hourlyReport struct {
	Source    string      `json:"source"`
	SourceURL string      `json:"source_url"`
	Place     string      `json:"place"`
	Lat       float64     `json:"lat"`
	Lon       float64     `json:"lon"`
	Elevation float64     `json:"elevation_m"`
	Hours     []hourEntry `json:"hours"`
	Note      string      `json:"note"`

	place place // for widgets
}

type hourEntry struct {
	Time       string   `json:"time"`
	Temp       *float64 `json:"temperature_c"`
	Apparent   *float64 `json:"apparent_c"`
	PrecipProb *float64 `json:"precip_prob"`
	Precip     *float64 `json:"precip_mm"`
	WindKmh    *float64 `json:"wind_kmh"`
	Code       *int     `json:"code"`
	Weather    string   `json:"weather"`
}

func buildHourly(city string, hours int) (*hourlyReport, error) {
	p, err := locate(parseQuery(city))
	if err != nil {
		return nil, err
	}
	var d struct {
		Elevation float64 `json:"elevation"`
		Hourly    struct {
			Time       []string   `json:"time"`
			Temp       []*float64 `json:"temperature_2m"`
			Apparent   []*float64 `json:"apparent_temperature"`
			PrecipProb []*float64 `json:"precipitation_probability"`
			Precip     []*float64 `json:"precipitation"`
			Wind       []*float64 `json:"wind_speed_10m"`
			Code       []*int     `json:"weather_code"`
		} `json:"hourly"`
	}
	// forecast_hours counts from the current hour.
	u := forecastURL(p, url.Values{
		"hourly":         {"temperature_2m,apparent_temperature,precipitation_probability,precipitation,wind_speed_10m,weather_code"},
		"forecast_hours": {strconv.Itoa(max(1, min(hours, maxHours)))},
	})
	if err := fetchJSON(u, &d); err != nil {
		return nil, err
	}
	at := func(s []*float64, i int) *float64 {
		if i < len(s) {
			return s[i]
		}
		return nil
	}
	r := &hourlyReport{
		Source:    "Open-Meteo",
		SourceURL: omForecastAPI,
		Place:     p.name,
		Lat:       p.lat,
		Lon:       p.lon,
		Elevation: d.Elevation,
		Hours:     []hourEntry{},
		Note:      joinNotes("Date numerice de model (ANM nu publică prognoză orară).", p.note),
		place:     p,
	}
	h := d.Hourly
	for i, t := range h.Time {
		e := hourEntry{
			Time:       t,
			Temp:       at(h.Temp, i),
			Apparent:   at(h.Apparent, i),
			PrecipProb: at(h.PrecipProb, i),
			Precip:     at(h.Precip, i),
			WindKmh:    at(h.Wind, i),
		}
		if i < len(h.Code) && h.Code[i] != nil {
			e.Code, e.Weather = h.Code[i], wmo(*h.Code[i])
		}
		r.Hours = append(r.Hours, e)
	}
	return r, nil
}

// ---------------------------------------------------------------------------
// UV index + thermal comfort (model values at the locality's elevation)
// ---------------------------------------------------------------------------

type uvReport struct {
	Source     string  `json:"source"`
	SourceURL  string  `json:"source_url"`
	Place      string  `json:"place"`
	Lat        float64 `json:"lat"`
	Lon        float64 `json:"lon"`
	Elevation  float64 `json:"elevation_m"`
	Time       string  `json:"time"`
	UVNow      float64 `json:"uv_now"`
	IsDay      bool    `json:"is_day"`
	UVMaxToday float64 `json:"uv_max_today"`
	UVMaxTime  string  `json:"uv_max_time"`
	Note       string  `json:"note"`

	hourly []uvPoint // today, for widgets
}

func buildUV(city string) (*uvReport, error) {
	p, err := locate(parseQuery(city))
	if err != nil {
		return nil, err
	}
	var d struct {
		Elevation float64 `json:"elevation"`
		Current   struct {
			Time  string  `json:"time"`
			UV    float64 `json:"uv_index"`
			IsDay int     `json:"is_day"`
		} `json:"current"`
		Hourly struct {
			Time []string   `json:"time"`
			UV   []*float64 `json:"uv_index"`
		} `json:"hourly"`
	}
	u := forecastURL(p, url.Values{"current": {"uv_index,is_day"}, "hourly": {"uv_index"}, "forecast_days": {"1"}})
	if err := fetchJSON(u, &d); err != nil {
		return nil, err
	}
	r := &uvReport{
		Source:    "Open-Meteo",
		SourceURL: omForecastAPI,
		Place:     p.name,
		Lat:       p.lat,
		Lon:       p.lon,
		Elevation: d.Elevation,
		Time:      d.Current.Time,
		UVNow:     d.Current.UV,
		IsDay:     d.Current.IsDay == 1,
		Note:      joinNotes("Valori de model (Open-Meteo). UV-ul crește cu altitudinea (~10–12% la 1000 m) și prin reflexie pe zăpadă/apă.", p.note),
	}
	today := isoDate(d.Current.Time)
	for i, t := range d.Hourly.Time {
		if i >= len(d.Hourly.UV) || d.Hourly.UV[i] == nil || isoDate(t) != today {
			continue
		}
		uv := *d.Hourly.UV[i]
		r.hourly = append(r.hourly, uvPoint{Time: t, UV: uv})
		if uv > r.UVMaxToday {
			r.UVMaxToday, r.UVMaxTime = uv, isoHM(t)
		}
	}
	return r, nil
}

type uvCategory struct{ name, icon, burn, advice string }

// uvInfo maps a UV index to its WHO category and protection advice.
func uvInfo(v float64) uvCategory {
	switch {
	case v < 3:
		return uvCategory{"Scăzut", "🟢", "mai mult de 60 min",
			"Protecție minimă; totuși ochelari de soare dacă cerul e senin."}
	case v < 6:
		return uvCategory{"Moderat", "🟡", "30–60 min",
			"Umbră la prânz, cremă SPF 30+, pălărie și ochelari de soare."}
	case v < 8:
		return uvCategory{"Ridicat", "🟠", "20–30 min",
			"Protecție necesară: SPF 30+, pălărie, ochelari; caută umbră între 11 și 16."}
	case v < 11:
		return uvCategory{"Foarte ridicat", "🔴", "10–20 min",
			"Protecție suplimentară: SPF 50+, îmbrăcăminte protectoare; evită soarele între 11 și 16."}
	}
	return uvCategory{"Extrem", "🟣", "sub 10 min",
		"Pericol maxim: rămâi în casă în jurul prânzului, protecție completă SPF 50+."}
}

type comfortReport struct {
	Source          string  `json:"source"`
	SourceURL       string  `json:"source_url"`
	Place           string  `json:"place"`
	Lat             float64 `json:"lat"`
	Lon             float64 `json:"lon"`
	Elevation       float64 `json:"elevation_m"`
	Time            string  `json:"time"`
	Temperature     float64 `json:"temperature_c"`
	Humidity        float64 `json:"humidity_pct"`
	WindKmh         float64 `json:"wind_kmh"`
	Weather         string  `json:"weather"`
	Apparent        float64 `json:"apparent_c"`
	IsDay           bool    `json:"is_day"`
	RadiationGlobal float64 `json:"radiation_global_wm2"`
	RadiationDirect float64 `json:"radiation_direct_wm2"`
	SunBoost        float64 `json:"sun_boost_c"`
	SunFeelEstimate float64 `json:"sun_feel_estimate_c"`
	Note            string  `json:"note"`

	code int // WMO weather code, for widgets
}

func buildComfort(city string) (*comfortReport, error) {
	p, err := locate(parseQuery(city))
	if err != nil {
		return nil, err
	}
	var d struct {
		Elevation float64 `json:"elevation"`
		Current   struct {
			Time        string  `json:"time"`
			Temperature float64 `json:"temperature_2m"`
			Humidity    float64 `json:"relative_humidity_2m"`
			Apparent    float64 `json:"apparent_temperature"`
			Wind        float64 `json:"wind_speed_10m"`
			WeatherCode int     `json:"weather_code"`
			IsDay       int     `json:"is_day"`
		} `json:"current"`
		Hourly struct {
			Time      []string   `json:"time"`
			Shortwave []*float64 `json:"shortwave_radiation"`
			Direct    []*float64 `json:"direct_radiation"`
		} `json:"hourly"`
	}
	u := forecastURL(p, url.Values{
		"current":       {"temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m,weather_code,is_day"},
		"hourly":        {"shortwave_radiation,direct_radiation"},
		"forecast_days": {"1"},
	})
	if err := fetchJSON(u, &d); err != nil {
		return nil, err
	}
	c := d.Current
	r := &comfortReport{
		Source:      "Open-Meteo",
		SourceURL:   omForecastAPI,
		Place:       p.name,
		Lat:         p.lat,
		Lon:         p.lon,
		Elevation:   d.Elevation,
		Time:        c.Time,
		Temperature: c.Temperature,
		Humidity:    c.Humidity,
		WindKmh:     c.Wind,
		Weather:     wmo(c.WeatherCode),
		Apparent:    c.Apparent,
		IsDay:       c.IsDay == 1,
		code:        c.WeatherCode,
		Note:        joinNotes("„La soare” = estimare euristică din radiația directă (~0.02 °C/W/m², atenuată de vânt), nu indice oficial. Valorile sunt de model, la altitudinea indicată (poate diferi de stațiile ANM).", p.note),
	}
	if len(c.Time) >= 13 {
		hour := c.Time[:13]
		for i, t := range d.Hourly.Time {
			if strings.HasPrefix(t, hour) {
				r.RadiationGlobal = deref(d.Hourly.Shortwave, i)
				r.RadiationDirect = deref(d.Hourly.Direct, i)
				break
			}
		}
	}
	if r.IsDay && r.RadiationDirect > 0 {
		// "La soare" heuristic: ~0.02 °C per W/m² of direct radiation, damped by
		// wind. Not an official index; the real feel depends on clothing/posture.
		windFactor := clamp(1-r.WindKmh/50, 0.3, 1)
		r.SunBoost = clamp(r.RadiationDirect*0.02*windFactor, 0, 18)
	}
	r.SunFeelEstimate = r.Apparent + r.SunBoost
	return r, nil
}

func deref(s []*float64, i int) float64 {
	if i < len(s) && s[i] != nil {
		return *s[i]
	}
	return 0
}

func clamp(v, lo, hi float64) float64 { return max(lo, min(v, hi)) }

// ---------------------------------------------------------------------------
// overview
// ---------------------------------------------------------------------------

type overviewReport struct {
	Now      report        `json:"now"`
	Forecast report        `json:"forecast"`
	Alerts   *alertsReport `json:"alerts"`
}

func buildOverview(o opts) (*overviewReport, error) {
	now, err := buildNow(o.city)
	if err != nil {
		return nil, err
	}
	forecast, err := buildForecast(o.city, o.days)
	if err != nil {
		return nil, err
	}
	return &overviewReport{Now: now, Forecast: forecast, Alerts: buildAlerts(o.meteoalarm)}, nil
}
