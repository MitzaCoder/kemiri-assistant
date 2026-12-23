package main

import (
	"fmt"
	"io"
	"strings"
)

// Text renderers. Each report prints the same fields its JSON form carries.

func printSource(w io.Writer, source, note string) {
	fmt.Fprintln(w, "   Sursă:", source)
	if note != "" {
		fmt.Fprintln(w, "   ℹ️", note)
	}
}

func (r *anmNow) render(w io.Writer) {
	fmt.Fprintln(w, "🌡️ VREMEA ACUM —", r.Place)
	fmt.Fprintf(w, "   Temperatură: %s °C\n", fmtNum(r.Temperature))
	if r.Humidity != nil {
		fmt.Fprintf(w, "   Umiditate: %s %%\n", fmtNum(r.Humidity))
	}
	if r.Wind != "" {
		fmt.Fprintln(w, "   Vânt:", r.Wind)
	}
	if r.Pressure != "" {
		fmt.Fprintln(w, "   Presiune:", r.Pressure)
	}
	if r.Phenomenon != "" && r.Phenomenon != "indisponibil" {
		fmt.Fprintln(w, "   Fenomen:", r.Phenomenon)
	}
	if r.ObservedAt != "" {
		fmt.Fprintln(w, "   Actualizat:", r.ObservedAt)
	}
	printSource(w, r.Source, r.Note)
}

// elevationSuffix is " (model ~818 m altitudine)", or "" when unknown.
func elevationSuffix(m float64) string {
	if m == 0 {
		return ""
	}
	return fmt.Sprintf(" (model ~%s m altitudine)", fmtFloat(m))
}

func (r *omNow) render(w io.Writer) {
	fmt.Fprintln(w, "🌡️ VREMEA ACUM —", r.Place+elevationSuffix(r.Elevation))
	fmt.Fprintf(w, "   Temperatură: %s °C\n", fmtFloat(r.Temperature))
	fmt.Fprintf(w, "   Umiditate: %s %%\n", fmtFloat(r.Humidity))
	fmt.Fprintf(w, "   Vânt: %s km/h\n", fmtFloat(r.WindKmh))
	fmt.Fprintln(w, "   Stare:", r.Weather)
	printSource(w, r.Source, r.Note)
}

// dayLine formats "   joi 24/09: 7…18 °C" for a forecast day.
func dayLine(date string, tmin, tmax *float64) string {
	var b strings.Builder
	b.WriteString("   ")
	if wd := roWeekday(date); wd != "" {
		b.WriteString(wd + " ")
	}
	fmt.Fprintf(&b, "%s: %s…%s °C", fmtDate(date), fmtNum(tmin), fmtNum(tmax))
	return b.String()
}

func (r *anmForecast) render(w io.Writer) {
	fmt.Fprintln(w, "📅 PROGNOZĂ —", r.Place)
	fmt.Fprintln(w, "   Sursă:", r.Source)
	if r.Emitted != "" {
		fmt.Fprintln(w, "   Prognoză emisă:", r.Emitted)
	}
	for _, d := range r.Days {
		line := dayLine(d.Date, d.TMin, d.TMax)
		if d.Desc != "" {
			line += " — " + descEmoji(d.Desc) + " " + d.Desc
		}
		fmt.Fprintln(w, line)
	}
	if r.Note != "" {
		fmt.Fprintln(w, "   ℹ️", r.Note)
	}
}

func (r *omForecast) render(w io.Writer) {
	fmt.Fprintln(w, "📅 PROGNOZĂ —", r.Place+elevationSuffix(r.Elevation))
	fmt.Fprintln(w, "   Sursă:", r.Source)
	for _, d := range r.Days {
		line := dayLine(d.Date, d.TMin, d.TMax)
		if d.Code != nil {
			line += " — " + wmo(*d.Code)
		}
		if d.PrecipProb != nil {
			line += fmt.Sprintf(" (precipitații: %d%%)", int(*d.PrecipProb))
		}
		fmt.Fprintln(w, line)
	}
	if r.Note != "" {
		fmt.Fprintln(w, "   ℹ️", r.Note)
	}
}

func (r *hourlyReport) render(w io.Writer) {
	fmt.Fprintln(w, "🕐 PROGNOZĂ PE ORE —", r.Place+elevationSuffix(r.Elevation))
	day := ""
	for _, h := range r.Hours {
		if d := isoDate(h.Time); d != day {
			day = d
			fmt.Fprintf(w, "   %s %s\n", roWeekday(d), fmtDate(d))
		}
		line := fmt.Sprintf("   %s  %s °C", isoHM(h.Time), fmtNum(h.Temp))
		if h.Apparent != nil {
			line += fmt.Sprintf(" (resimțită %s °C)", fmtNum(h.Apparent))
		}
		if h.Weather != "" {
			line += " — " + h.Weather
		}
		if h.PrecipProb != nil {
			line += fmt.Sprintf(", precipitații %d%%", int(*h.PrecipProb))
			if h.Precip != nil && *h.Precip > 0 {
				line += fmt.Sprintf(" (%s mm)", fmtNum(h.Precip))
			}
		}
		if h.WindKmh != nil {
			line += fmt.Sprintf(", vânt %s km/h", fmtNum(h.WindKmh))
		}
		fmt.Fprintln(w, line)
	}
	printSource(w, r.Source, r.Note)
}

func (r *uvReport) render(w io.Writer) {
	fmt.Fprintf(w, "🕶️ INDICE UV — %s (model ~%s m altitudine)\n", r.Place, fmtFloat(r.Elevation))
	if t := isoHM(r.Time); t != "" {
		fmt.Fprintln(w, "   Ora locală:", t)
	}
	if !r.IsDay {
		fmt.Fprintln(w, "   🌙 E noapte — indicele UV e ~0, fără risc solar acum.")
		if r.UVMaxTime != "" {
			fmt.Fprintf(w, "   Maxim prognozat azi: %s la ora %s\n", fmtFloat(r.UVMaxToday), r.UVMaxTime)
		}
		fmt.Fprintln(w, "   Sursă:", r.Source)
		return
	}
	info := uvInfo(r.UVNow)
	fmt.Fprintf(w, "   Acum: UV %s → %s %s\n", fmtFloat(r.UVNow), info.icon, info.name)
	if r.UVMaxTime != "" {
		fmt.Fprintf(w, "   Maxim azi (prognoză): %s la ora %s\n", fmtFloat(r.UVMaxToday), r.UVMaxTime)
	}
	fmt.Fprintln(w, "   ⏱️ Piele sensibilă poate arde în ~"+info.burn)
	fmt.Fprintln(w, "   🛡️", info.advice)
	printSource(w, r.Source, r.Note)
}

func (r *comfortReport) render(w io.Writer) {
	fmt.Fprintf(w, "🧥 CONFORT TERMIC — %s (model ~%s m altitudine)\n", r.Place, fmtFloat(r.Elevation))
	fmt.Fprintf(w, "   Aer: %s °C | Umiditate: %s %% | Vânt: %s km/h\n",
		fmtFloat(r.Temperature), fmtFloat(r.Humidity), fmtFloat(r.WindKmh))
	if r.Weather != "" {
		fmt.Fprintln(w, "   Stare:", r.Weather)
	}
	fmt.Fprintf(w, "   🌤️ Resimțită la umbră: %s °C\n", fmtFloat(r.Apparent))
	if !r.IsDay {
		fmt.Fprintln(w, "   🌙 E noapte — fără aport solar (estimarea „la soare” nu se aplică).")
	} else {
		fmt.Fprintf(w, "   ☀️ Radiație solară acum: %s W/m² (total), %s W/m² (direct)\n",
			fmtFloat(r.RadiationGlobal), fmtFloat(r.RadiationDirect))
		fmt.Fprintf(w, "   🔆 La soare (estimare): ~%s °C resimțiți (+%s °C față de umbră)\n",
			fmtFloat(r.SunFeelEstimate), fmtFloat(r.SunBoost))
	}
	printSource(w, r.Source, r.Note)
}

func renderAnmAlert(w io.Writer, a anmAlert, indent string) {
	at := a.Attrs
	title := at.Type
	if title == "" {
		title = "Avertizare"
	}
	if at.Color != "" {
		title += " (" + at.Color + ")"
	}
	fmt.Fprintln(w, indent+levelIcon(at.Color), title)
	d := a.details()
	for _, f := range []struct{ label, value string }{
		{"Fenomene vizate", d.Phenomena},
		{"Zonă afectată", d.Zone},
		{"Interval", d.Interval},
	} {
		if f.value != "" {
			fmt.Fprintf(w, "%s   %s: %s\n", indent, f.label, f.value)
		}
	}
	if at.From != "" || at.Until != "" {
		fmt.Fprintf(w, "%s   Valabil: %s → %s\n", indent, at.From, at.Until)
	}
}

const maxMeteoalarmLines = 15

func (r *alertsReport) render(w io.Writer) {
	fmt.Fprintln(w, "🚨 ALERTE METEO OFICIALE — ANM")
	if len(r.General) == 0 {
		fmt.Fprintln(w, "   ✓ Nu există atenționări/avertizări generale în vigoare.")
	}
	for _, a := range r.General {
		renderAnmAlert(w, a, "   ")
	}
	if len(r.Nowcasting) == 0 {
		fmt.Fprintln(w, "   ✓ Nu există avertizări nowcasting active.")
	} else {
		fmt.Fprintln(w, "   — Nowcasting (vreme severă imediată):")
		for _, a := range r.Nowcasting {
			renderAnmAlert(w, a, "      ")
		}
	}
	for _, e := range r.Errors {
		fmt.Fprintln(w, "   ⚠️", e)
	}

	ma := r.Meteoalarm
	switch {
	case ma == nil:
		return
	case ma.Error != "":
		fmt.Fprintln(w, "   ⚠️ MeteoAlarm:", ma.Error)
		return
	}
	fmt.Fprintf(w, "   🌍 Cross-check MeteoAlarm (Europa): 🟡 %d | 🟠 %d | 🔴 %d\n",
		ma.Counts.Yellow, ma.Counts.Orange, ma.Counts.Red)
	for _, e := range ma.Entries[:min(len(ma.Entries), maxMeteoalarmLines)] {
		color := map[int]string{3: "portocaliu", 4: "roșu"}[e.Level]
		if color == "" {
			color = "galben"
		}
		fmt.Fprintf(w, "      • %s %s | %s | %s → %s\n",
			levelIcon(color), strings.Join(e.Areas, ", "), e.Severity, isoDate(e.Onset), isoDate(e.Expires))
	}
	if n := len(ma.Entries) - maxMeteoalarmLines; n > 0 {
		fmt.Fprintf(w, "      … și încă %d avertizări.\n", n)
	}
}

func (r *overviewReport) render(w io.Writer) {
	r.Now.render(w)
	fmt.Fprintln(w)
	r.Forecast.render(w)
	fmt.Fprintln(w)
	r.Alerts.render(w)
}

const maxStationLines = 60

func (r *citiesReport) render(w io.Writer) {
	fmt.Fprintf(w, "📋 Orașe cu prognoză oficială ANM (%d):\n", len(r.ForecastCities))
	for _, c := range r.ForecastCities {
		fmt.Fprintln(w, "   •", c)
	}
	fmt.Fprintln(w)
	fmt.Fprintf(w, "🗼 Stații ANM pentru vremea actuală (%d):\n", len(r.Stations))
	for _, s := range r.Stations[:min(len(r.Stations), maxStationLines)] {
		fmt.Fprintln(w, "   •", s)
	}
	if n := len(r.Stations) - maxStationLines; n > 0 {
		fmt.Fprintf(w, "   … și încă %d stații (vremea now folosește potrivire automată).\n", n)
	}
	for _, e := range r.Errors {
		fmt.Fprintln(w, "   ⚠️", e)
	}
}

// runCheck probes every data source and reports whether all of them answered.
func runCheck(w io.Writer) bool {
	endpoints := []struct{ name, url string }{
		{"ANM prognoza-orase", anmBase + "/prognoza-orase"},
		{"ANM starea-vremii", anmBase + "/starea-vremii"},
		{"ANM avertizari-generale", anmBase + "/avertizari-generale"},
		{"ANM avertizari-nowcasting", anmBase + "/avertizari-nowcasting"},
		{"Open-Meteo forecast", omForecastAPI + "?latitude=44.43&longitude=26.10&current=temperature_2m"},
		{"Open-Meteo geocoding", omGeoAPI + "?name=Bucuresti&count=1"},
		{"MeteoAlarm RO (Atom)", meteoalarmAtom},
	}
	ok := true
	for _, e := range endpoints {
		body, err := httpGet(e.url)
		switch {
		case err != nil:
			ok = false
			fmt.Fprintf(w, "✘ %s — %v\n", e.name, err)
		case len(body) == 0 || strings.Contains(strings.ToLower(string(body)), "<html"):
			ok = false
			fmt.Fprintf(w, "✘ %s — răspuns suspect (%d B)\n", e.name, len(body))
		default:
			fmt.Fprintf(w, "✔ %s — %d B\n", e.name, len(body))
		}
	}
	return ok
}
