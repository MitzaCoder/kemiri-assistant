package main

import (
	"encoding/json"
	"fmt"
	"io"
	"math"
	"os"
	"strconv"
	"strings"
)

const dataSource = "Monitorul Prețurilor (Consiliul Concurenței): prețurile raportate de Petrom, OMV, MOL, Lukoil, Rompetrol, SOCAR și Gazprom; fără stații independente sau de hipermarket"

// Widgets for the Kemiri Assistant web and Android apps: with KEMIRI_ASSISTANT_WIDGETS=1 the
// result is also printed on stderr as a card line, which the app draws and
// the model never reads.
const (
	widgetPrefix = "@@kemiri-assistant-widget "
	widgetLimit  = 10
)

var widgetOut io.Writer = os.Stderr

func widgetsEnabled() bool { return os.Getenv("KEMIRI_ASSISTANT_WIDGETS") == "1" }

func emitWidget(w io.Writer, r result) {
	card := r
	card.Stations = r.Stations[:min(widgetLimit, len(r.Stations))]
	b, err := json.Marshal(struct {
		Type string `json:"type"`
		result
	}{"fuel.stations", card})
	if err == nil {
		fmt.Fprintf(w, "%s%s\n", widgetPrefix, b)
	}
}

func lei(v float64) string {
	return strings.Replace(strconv.FormatFloat(v, 'f', 2, 64), ".", ",", 1) + " lei"
}

func km(v float64) string {
	if v < 10 {
		return strings.Replace(strconv.FormatFloat(v, 'f', 1, 64), ".", ",", 1) + " km"
	}
	return strconv.Itoa(int(math.Round(v))) + " km"
}

func duration(min float64) string {
	h, m := int(min)/60, int(min)%60
	if h == 0 {
		return fmt.Sprintf("%d min", m)
	}
	return fmt.Sprintf("%d h %02d min", h, m)
}

func (o origin) describe() string {
	if o.Source != "gps" {
		return o.Label
	}
	var bits []string
	if o.Accuracy != nil {
		bits = append(bits, fmt.Sprintf("±%d m", int(math.Round(*o.Accuracy))))
	}
	if o.AgeMin != nil {
		bits = append(bits, "acum "+humanAge(minutes(*o.AgeMin)))
	}
	if len(bits) == 0 {
		return o.Label
	}
	return o.Label + " (" + strings.Join(bits, ", ") + ")"
}

func writeText(w io.Writer, r result, limit int) {
	fl := r.Fuel.Label
	switch r.Mode {
	case "near":
		fmt.Fprintf(w, "⛽ %s — cele mai ieftine lângă %s, rază %s\n", fl, r.Origin.describe(), km(r.RadiusKm))
		if r.Origin.Heading != nil {
			fmt.Fprintf(w, "   în mers spre %s: doar stațiile din față", compassPoint(*r.Origin.Heading))
			if r.Behind > 0 {
				fmt.Fprintf(w, " (%d în spate omise; --all-directions le arată)", r.Behind)
			}
			fmt.Fprintln(w)
		}
	case "route":
		rt := r.Route
		stops := append([]string{r.Origin.describe()}, rt.Via...)
		fmt.Fprintf(w, "⛽ %s — cele mai ieftine pe traseu: %s → %s (%s, ~%s), la cel mult %s de drum\n",
			fl, strings.Join(stops, " → "), r.Destination.Name, km(rt.DistanceKm), duration(rt.DurationMin), km(rt.CorridorKm))
		if rt.MaxKm > 0 {
			fmt.Fprintf(w, "   doar în primii %s\n", km(rt.MaxKm))
		}
	}
	if len(r.Stations) == 0 {
		fmt.Fprintln(w, "Nicio stație din Monitorul Prețurilor nu vinde acest carburant aici.")
	}
	for i, h := range r.Stations[:min(limit, len(r.Stations))] {
		fmt.Fprintf(w, "%2d. %s  %s %s · %s · %s · %s · raportat %s\n",
			i+1, lei(h.Price), h.Brand, h.Name, h.Product, where(h, r.Mode), h.Address, h.Updated.In(bucharest).Format("02.01 15:04"))
	}
	if r.Mode == "near" && r.Nearest != nil && len(r.Stations) > 1 && r.Nearest.ID != r.Stations[0].ID {
		n := r.Nearest
		fmt.Fprintf(w, "Cea mai apropiată: %s %s · %s · %s %s\n", n.Brand, n.Name, lei(n.Price), km(n.DistanceKm), compassPoint(n.Bearing))
	}
	if len(r.Stations) > 1 {
		lo, hi := r.Stations[0].Price, r.Stations[len(r.Stations)-1].Price
		fmt.Fprintf(w, "%d stații cu %s; prețuri între %s și %s.\n", r.Total, fl, lei(lo), lei(hi))
	}
	for _, n := range r.Notes {
		fmt.Fprintln(w, "Notă: "+n)
	}
	fmt.Fprintf(w, "Sursa: %s. %s.\n", dataSource, r.Data)
}

func where(h stationHit, mode string) string {
	if mode == "route" && h.AlongKm != nil {
		s := "la km " + strconv.Itoa(int(math.Round(*h.AlongKm)))
		if *h.OffKm >= 0.2 {
			s += ", " + km(*h.OffKm) + " de drum"
		}
		return s
	}
	return km(h.DistanceKm) + " " + compassPoint(h.Bearing)
}
