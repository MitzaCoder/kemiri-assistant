package main

import (
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Widgets for the Kemiri Assistant web app. When KEMIRI_ASSISTANT_WIDGETS=1 (the web app sets it
// for the commands its agent runs), each card is printed on stderr as
//
//	@@kemiri-assistant-widget {"type":"weather.now",...}
//
// The web app removes these lines before the model sees the output and draws
// the JSON as cards, so the model neither reads the card data nor has to
// write it out again. stderr keeps them out of pipes (`| head`), and --json
// output never carries widgets.

const widgetPrefix = "@@kemiri-assistant-widget "

func widgetsEnabled() bool { return os.Getenv("KEMIRI_ASSISTANT_WIDGETS") == "1" }

// widgetOut is where widget lines go; tests swap it.
var widgetOut io.Writer = os.Stderr

// widgeter is a report that can be shown as cards.
type widgeter interface{ widgets() []any }

func emitWidgets(w io.Writer, r report) {
	wr, ok := r.(widgeter)
	if !ok {
		return
	}
	for _, card := range wr.widgets() {
		b, err := json.Marshal(card)
		if err != nil {
			continue
		}
		fmt.Fprintf(w, "%s%s\n", widgetPrefix, b)
	}
}

// ---------------------------------------------------------------------------
// Sky codes, shared with the web app's weather icons
// ---------------------------------------------------------------------------

const (
	skyClear    = "clear"
	skyPartly   = "partly"
	skyCloudy   = "cloudy"
	skyOvercast = "overcast"
	skyFog      = "fog"
	skyDrizzle  = "drizzle"
	skyRain     = "rain"
	skyShowers  = "showers"
	skySleet    = "sleet"
	skySnow     = "snow"
	skyStorm    = "storm"
)

func wmoSky(code int) string {
	switch code {
	case 0:
		return skyClear
	case 1, 2:
		return skyPartly
	case 3:
		return skyOvercast
	case 45, 48:
		return skyFog
	case 51, 53, 55:
		return skyDrizzle
	case 56, 57, 66, 67:
		return skySleet
	case 61, 63, 65:
		return skyRain
	case 71, 73, 75, 77, 85, 86:
		return skySnow
	case 80, 81, 82:
		return skyShowers
	case 95, 96, 99:
		return skyStorm
	}
	return ""
}

// wmoText is the description of a WMO code without its emoji.
func wmoText(code int) string {
	_, text, _ := strings.Cut(wmo(code), " ")
	return text
}

// textSky classifies Romanian weather text (ANM forecasts and stations);
// "" when nothing matches. Precipitation wins over cloud cover.
func textSky(s string) string {
	t := strings.ToLower(stripDiacritics(s))
	has := func(words ...string) bool {
		return slices.ContainsFunc(words, func(w string) bool { return strings.Contains(t, w) })
	}
	switch {
	case has("furtuna", "grindina", "oraj", "descarcari"):
		return skyStorm
	case has("lapovita", "mazariche"):
		return skySleet
	case has("ninsoare", "ninsori", "ninge", "zapada"):
		return skySnow
	case has("aversa", "averse"):
		return skyShowers
	case has("burnita"):
		return skyDrizzle
	case has("ploaie", "ploi"):
		return skyRain
	case has("ceata", "cetos", "invizibil"):
		return skyFog
	case has("acoperit", "innorat"):
		return skyOvercast
	case has("variabil", "partial"):
		return skyPartly
	case has("noros", "norii"):
		return skyCloudy
	case has("senin"):
		return skyClear
	}
	return ""
}

// ---------------------------------------------------------------------------
// Open-Meteo data at one point, to fill in what ANM stations do not report
// ---------------------------------------------------------------------------

type pointWeather struct {
	Elevation float64 `json:"elevation"`
	Current   struct {
		Time     string  `json:"time"`
		Temp     float64 `json:"temperature_2m"`
		Apparent float64 `json:"apparent_temperature"`
		Humidity float64 `json:"relative_humidity_2m"`
		Wind     float64 `json:"wind_speed_10m"`
		Gust     float64 `json:"wind_gusts_10m"`
		WindDir  float64 `json:"wind_direction_10m"`
		Pressure float64 `json:"pressure_msl"`
		Code     int     `json:"weather_code"`
		IsDay    int     `json:"is_day"`
	} `json:"current"`
	Hourly struct {
		Time  []string   `json:"time"`
		Temp  []*float64 `json:"temperature_2m"`
		Pop   []*float64 `json:"precipitation_probability"`
		Code  []*int     `json:"weather_code"`
		IsDay []*int     `json:"is_day"`
	} `json:"hourly"`
	Daily struct {
		Min     []*float64 `json:"temperature_2m_min"`
		Max     []*float64 `json:"temperature_2m_max"`
		Sunrise []string   `json:"sunrise"`
		Sunset  []string   `json:"sunset"`
		UVMax   []*float64 `json:"uv_index_max"`
	} `json:"daily"`
}

const hourlyCardHours = 24

func fetchPoint(p place) (*pointWeather, error) {
	var d pointWeather
	u := forecastURL(p, url.Values{
		"current":        {"temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,wind_gusts_10m,wind_direction_10m,pressure_msl,weather_code,is_day"},
		"hourly":         {"temperature_2m,precipitation_probability,weather_code,is_day"},
		"forecast_hours": {strconv.Itoa(hourlyCardHours)},
		"daily":          {"temperature_2m_min,temperature_2m_max,sunrise,sunset,uv_index_max"},
		"forecast_days":  {"1"},
	})
	if err := fetchJSON(u, &d); err != nil {
		return nil, err
	}
	return &d, nil
}

func (p *pointWeather) today() *todayInfo {
	at := func(s []*float64) *float64 {
		if len(s) > 0 {
			return s[0]
		}
		return nil
	}
	first := func(s []string) string {
		if len(s) > 0 {
			return isoHM(s[0])
		}
		return ""
	}
	return &todayInfo{
		Min:     at(p.Daily.Min),
		Max:     at(p.Daily.Max),
		Sunrise: first(p.Daily.Sunrise),
		Sunset:  first(p.Daily.Sunset),
		UVMax:   at(p.Daily.UVMax),
	}
}

func (p *pointWeather) hours() []hourPoint {
	h := p.Hourly
	out := make([]hourPoint, 0, len(h.Time))
	for i, t := range h.Time {
		hp := hourPoint{Time: t}
		if i < len(h.Temp) {
			hp.Temp = h.Temp[i]
		}
		if i < len(h.Pop) {
			hp.Pop = h.Pop[i]
		}
		if i < len(h.Code) && h.Code[i] != nil {
			hp.Sky = wmoSky(*h.Code[i])
		}
		if i < len(h.IsDay) && h.IsDay[i] != nil {
			hp.IsDay = *h.IsDay[i] == 1
		}
		out = append(out, hp)
	}
	return out
}

// ---------------------------------------------------------------------------
// weather.now
// ---------------------------------------------------------------------------

type nowCard struct {
	Type          string      `json:"type"`
	Place         string      `json:"place"`
	Station       string      `json:"station,omitempty"`
	Source        string      `json:"source"` // "anm" or "open-meteo"
	Elevation     *float64    `json:"elevation_m,omitempty"`
	Observed      string      `json:"observed,omitempty"` // local ISO time
	Temp          *float64    `json:"temp"`
	Feels         *float64    `json:"feels,omitempty"`
	Humidity      *float64    `json:"humidity,omitempty"`
	WindKmh       *float64    `json:"wind_kmh,omitempty"`
	GustKmh       *float64    `json:"gust_kmh,omitempty"`
	WindFrom      *float64    `json:"wind_from_deg,omitempty"`
	Pressure      *float64    `json:"pressure_hpa,omitempty"`
	PressureTrend string      `json:"pressure_trend,omitempty"` // up, down, steady
	Condition     string      `json:"condition,omitempty"`
	Sky           string      `json:"sky"`
	IsDay         bool        `json:"is_day"`
	Snow          string      `json:"snow,omitempty"`
	Today         *todayInfo  `json:"today,omitempty"`
	Hourly        []hourPoint `json:"hourly,omitempty"`
	Note          string      `json:"note,omitempty"`
}

type todayInfo struct {
	Min     *float64 `json:"min"`
	Max     *float64 `json:"max"`
	Sunrise string   `json:"sunrise,omitempty"`
	Sunset  string   `json:"sunset,omitempty"`
	UVMax   *float64 `json:"uv_max,omitempty"`
}

type hourPoint struct {
	Time  string   `json:"t"`
	Temp  *float64 `json:"temp"`
	Pop   *float64 `json:"pop,omitempty"`
	Sky   string   `json:"sky,omitempty"`
	IsDay bool     `json:"day"`
}

func ptr[T any](v T) *T { return &v }

// round1 rounds to one decimal, for values the card derives itself.
func round1(v float64) *float64 { return ptr(math.Round(v*10) / 10) }

func (r *anmNow) widgets() []any {
	c := nowCard{
		Type:      "weather.now",
		Place:     r.Place,
		Station:   r.Station,
		Source:    "anm",
		Observed:  anmTimeISO(r.ObservedAt),
		Temp:      r.Temperature,
		Humidity:  r.Humidity,
		Condition: firstAvailable(r.Phenomenon, r.Cloudiness),
		Snow:      availableOr(r.Snow, ""),
		Note:      r.Note,
	}
	c.Sky = firstNonEmpty(textSky(availableOr(r.Phenomenon, "")), textSky(availableOr(r.Cloudiness, "")))
	if kmh, from, ok := parseAnmWind(r.Wind); ok {
		c.WindKmh = round1(kmh)
		c.WindFrom = from
	}
	c.Pressure, c.PressureTrend = parseAnmPressure(r.Pressure)
	c.IsDay = guessDay(c.Observed)

	if r.Lat != 0 || r.Lon != 0 {
		if p, err := fetchPoint(place{lat: r.Lat, lon: r.Lon, elevation: r.elevation}); err == nil {
			c.Elevation = &p.Elevation
			c.IsDay = p.Current.IsDay == 1
			if c.Temp != nil {
				// Model feels-like offset, applied to the measured temperature.
				c.Feels = round1(*c.Temp + p.Current.Apparent - p.Current.Temp)
			}
			if c.Sky == "" {
				c.Sky = wmoSky(p.Current.Code)
			}
			if c.Condition == "" {
				c.Condition = wmoText(p.Current.Code)
			}
			c.Today = p.today()
			c.Hourly = p.hours()
		}
	}
	return []any{c}
}

func (r *omNow) widgets() []any {
	c := nowCard{
		Type:      "weather.now",
		Place:     r.Place,
		Source:    "open-meteo",
		Temp:      ptr(r.Temperature),
		Humidity:  ptr(r.Humidity),
		WindKmh:   ptr(r.WindKmh),
		Condition: wmoText(r.code),
		Sky:       wmoSky(r.code),
		Note:      r.Note,
	}
	if p, err := fetchPoint(place{lat: r.Lat, lon: r.Lon, elevation: r.Elevation}); err == nil {
		c.fillFrom(p)
	}
	return []any{c}
}

// fillFrom adds the model data a bare Open-Meteo reading lacks.
func (c *nowCard) fillFrom(p *pointWeather) {
	c.Elevation = &p.Elevation
	c.Observed = p.Current.Time
	c.Feels = ptr(p.Current.Apparent)
	c.GustKmh = ptr(p.Current.Gust)
	c.WindFrom = ptr(p.Current.WindDir)
	c.Pressure = ptr(p.Current.Pressure)
	c.IsDay = p.Current.IsDay == 1
	c.Today = p.today()
	c.Hourly = p.hours()
}

// The hourly report shows as a now card: its strip covers the next 24 hours.
func (r *hourlyReport) widgets() []any {
	p, err := fetchPoint(r.place)
	if err != nil {
		return nil
	}
	c := nowCard{
		Type:      "weather.now",
		Place:     r.Place,
		Source:    "open-meteo",
		Temp:      ptr(p.Current.Temp),
		Humidity:  ptr(p.Current.Humidity),
		WindKmh:   ptr(p.Current.Wind),
		Condition: wmoText(p.Current.Code),
		Sky:       wmoSky(p.Current.Code),
	}
	c.fillFrom(p)
	return []any{c}
}

// anmTimeISO turns ANM's "24-09-2026 ora 03:00" into "2026-09-24T03:00".
func anmTimeISO(s string) string {
	t, err := time.Parse("02-01-2006 ora 15:04", strings.Join(strings.Fields(s), " "))
	if err != nil {
		return ""
	}
	return t.Format("2006-01-02T15:04")
}

// guessDay is the day/night fallback when no model data is available.
func guessDay(iso string) bool {
	hm := isoHM(iso)
	if hm == "" {
		return true
	}
	h, _ := strconv.Atoi(hm[:2])
	return h >= 7 && h < 19
}

var anmWind = regexp.MustCompile(`([\d.]+)\s*m/s(?:.*?:\s*([A-Za-z]+))?`)

// Romanian compass points: V is west (vest).
var roCompass = map[string]float64{
	"N": 0, "NNE": 22.5, "NE": 45, "ENE": 67.5, "E": 90, "ESE": 112.5, "SE": 135, "SSE": 157.5,
	"S": 180, "SSV": 202.5, "SV": 225, "VSV": 247.5, "V": 270, "VNV": 292.5, "NV": 315, "NNV": 337.5,
}

// parseAnmWind reads "1.9 m/s, directia : VNV" as km/h plus the direction the
// wind blows from (nil when calm or unknown).
func parseAnmWind(s string) (kmh float64, from *float64, ok bool) {
	m := anmWind.FindStringSubmatch(s)
	if m == nil {
		return 0, nil, false
	}
	ms, err := strconv.ParseFloat(m[1], 64)
	if err != nil {
		return 0, nil, false
	}
	if deg, known := roCompass[strings.ToUpper(m[2])]; known {
		from = &deg
	}
	return ms * 3.6, from, true
}

// parseAnmPressure reads "1009.2 mb, in crestere" as hPa and a trend.
func parseAnmPressure(s string) (*float64, string) {
	value, rest, _ := strings.Cut(s, " ")
	v, err := strconv.ParseFloat(value, 64)
	if err != nil {
		return nil, ""
	}
	switch t := normalize(rest); {
	case strings.Contains(t, "crestere"):
		return &v, "up"
	case strings.Contains(t, "scadere"):
		return &v, "down"
	case strings.Contains(t, "stationar"):
		return &v, "steady"
	}
	return &v, ""
}

func availableOr(s, fallback string) string {
	if s == "" || normalize(s) == "indisponibil" {
		return fallback
	}
	return strings.TrimSpace(s)
}

func firstAvailable(values ...string) string {
	for _, v := range values {
		if v = availableOr(v, ""); v != "" {
			return strings.ToUpper(v[:1]) + v[1:]
		}
	}
	return ""
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}

// ---------------------------------------------------------------------------
// weather.forecast
// ---------------------------------------------------------------------------

type forecastCard struct {
	Type    string        `json:"type"`
	Place   string        `json:"place"`
	Source  string        `json:"source"` // "anm" or "open-meteo"
	Emitted string        `json:"emitted,omitempty"`
	Days    []forecastDay `json:"days"`
	Note    string        `json:"note,omitempty"`
}

type forecastDay struct {
	Date string   `json:"date"`
	Min  *float64 `json:"min"`
	Max  *float64 `json:"max"`
	Sky  string   `json:"sky"`
	Text string   `json:"text,omitempty"`
	Pop  *float64 `json:"pop,omitempty"`
}

func (r *anmForecast) widgets() []any {
	c := forecastCard{Type: "weather.forecast", Place: r.Place, Source: "anm", Emitted: r.Emitted, Note: r.Note}
	for _, d := range r.Days {
		c.Days = append(c.Days, forecastDay{Date: d.Date, Min: d.TMin, Max: d.TMax, Sky: textSky(d.Desc), Text: d.Desc})
	}
	return []any{c}
}

func (r *omForecast) widgets() []any {
	c := forecastCard{Type: "weather.forecast", Place: r.Place, Source: "open-meteo", Note: r.Note}
	for _, d := range r.Days {
		day := forecastDay{Date: d.Date, Min: d.TMin, Max: d.TMax, Pop: d.PrecipProb}
		if d.Code != nil {
			day.Sky, day.Text = wmoSky(*d.Code), wmoText(*d.Code)
		}
		c.Days = append(c.Days, day)
	}
	return []any{c}
}

// ---------------------------------------------------------------------------
// weather.alerts
// ---------------------------------------------------------------------------

type alertsCard struct {
	Type       string          `json:"type"`
	General    []alertItem     `json:"general"`
	Nowcasting []alertItem     `json:"nowcasting"`
	Errors     []string        `json:"errors,omitempty"`
	Meteoalarm *meteoalarmCard `json:"meteoalarm,omitempty"`
}

type alertItem struct {
	Level     string   `json:"level"` // info, yellow, orange, red
	Kind      string   `json:"kind"`  // e.g. "Avertizare", "Informare meteorologică"
	Color     string   `json:"color,omitempty"`
	Phenomena string   `json:"phenomena,omitempty"`
	Zone      string   `json:"zone,omitempty"`
	Interval  string   `json:"interval,omitempty"`
	From      string   `json:"from,omitempty"`
	Until     string   `json:"until,omitempty"`
	Body      []string `json:"body,omitempty"`
}

type meteoalarmCard struct {
	Yellow  int               `json:"yellow"`
	Orange  int               `json:"orange"`
	Red     int               `json:"red"`
	Entries []meteoalarmEntry `json:"entries"`
	Error   string            `json:"error,omitempty"`
}

const maxMeteoalarmCardEntries = 40

func alertLevel(color string) string {
	switch c := normalize(color); {
	case strings.Contains(c, "rosu"):
		return "red"
	case strings.Contains(c, "portocaliu"):
		return "orange"
	case strings.Contains(c, "galben"):
		return "yellow"
	}
	return "info"
}

func alertItems(alerts []anmAlert) []alertItem {
	out := []alertItem{}
	for _, a := range alerts {
		d := a.details()
		out = append(out, alertItem{
			Level:     alertLevel(a.Attrs.Color),
			Kind:      firstNonEmpty(a.Attrs.Type, "Avertizare"),
			Color:     a.Attrs.Color,
			Phenomena: d.Phenomena,
			Zone:      d.Zone,
			Interval:  d.Interval,
			From:      a.Attrs.From,
			Until:     a.Attrs.Until,
			Body:      d.Body,
		})
	}
	return out
}

func (r *alertsReport) widgets() []any {
	c := alertsCard{
		Type:       "weather.alerts",
		General:    alertItems(r.General),
		Nowcasting: alertItems(r.Nowcasting),
		Errors:     r.Errors,
	}
	if ma := r.Meteoalarm; ma != nil {
		c.Meteoalarm = &meteoalarmCard{
			Yellow:  ma.Counts.Yellow,
			Orange:  ma.Counts.Orange,
			Red:     ma.Counts.Red,
			Entries: ma.Entries[:min(len(ma.Entries), maxMeteoalarmCardEntries)],
			Error:   ma.Error,
		}
	}
	return []any{c}
}

// ---------------------------------------------------------------------------
// weather.uv and weather.comfort
// ---------------------------------------------------------------------------

type uvCard struct {
	Type      string    `json:"type"`
	Place     string    `json:"place"`
	Elevation float64   `json:"elevation_m"`
	Time      string    `json:"time"`
	IsDay     bool      `json:"is_day"`
	UV        float64   `json:"uv"`
	Max       float64   `json:"uv_max"`
	MaxTime   string    `json:"uv_max_time,omitempty"`
	Hourly    []uvPoint `json:"hourly"`
}

type uvPoint struct {
	Time string  `json:"t"`
	UV   float64 `json:"uv"`
}

func (r *uvReport) widgets() []any {
	return []any{uvCard{
		Type:      "weather.uv",
		Place:     r.Place,
		Elevation: r.Elevation,
		Time:      r.Time,
		IsDay:     r.IsDay,
		UV:        r.UVNow,
		Max:       r.UVMaxToday,
		MaxTime:   r.UVMaxTime,
		Hourly:    r.hourly,
	}}
}

type comfortCard struct {
	Type      string  `json:"type"`
	Place     string  `json:"place"`
	Elevation float64 `json:"elevation_m"`
	Time      string  `json:"time"`
	IsDay     bool    `json:"is_day"`
	Temp      float64 `json:"temp"`
	Feels     float64 `json:"feels"`
	SunFeel   float64 `json:"sun_feel"`
	SunBoost  float64 `json:"sun_boost"`
	Humidity  float64 `json:"humidity"`
	WindKmh   float64 `json:"wind_kmh"`
	RadGlobal float64 `json:"radiation_global"`
	RadDirect float64 `json:"radiation_direct"`
	Condition string  `json:"condition,omitempty"`
	Sky       string  `json:"sky"`
}

func (r *comfortReport) widgets() []any {
	return []any{comfortCard{
		Type:      "weather.comfort",
		Place:     r.Place,
		Elevation: r.Elevation,
		Time:      r.Time,
		IsDay:     r.IsDay,
		Temp:      r.Temperature,
		Feels:     r.Apparent,
		SunFeel:   r.SunFeelEstimate,
		SunBoost:  r.SunBoost,
		Humidity:  r.Humidity,
		WindKmh:   r.WindKmh,
		RadGlobal: r.RadiationGlobal,
		RadDirect: r.RadiationDirect,
		Condition: wmoText(r.code),
		Sky:       wmoSky(r.code),
	}}
}

func (r *overviewReport) widgets() []any {
	var out []any
	for _, part := range []report{r.Now, r.Forecast, r.Alerts} {
		if w, ok := part.(widgeter); ok {
			out = append(out, w.widgets()...)
		}
	}
	return out
}
