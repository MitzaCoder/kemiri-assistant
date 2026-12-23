package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Widgets for the Kemiri Assistant web app. When KEMIRI_ASSISTANT_WIDGETS=1 (the web app sets it
// for the commands its agent runs), each card is printed on stderr as
//
//	@@kemiri-assistant-widget {"type":"train.board",...}
//
// The web app removes these lines before the model sees the output and draws
// the JSON as cards. stderr keeps stdout valid JSON for `| jq`.

const widgetPrefix = "@@kemiri-assistant-widget "

func widgetsEnabled() bool { return os.Getenv("KEMIRI_ASSISTANT_WIDGETS") == "1" }

// widgetOut is where widget lines go; tests swap it.
var widgetOut io.Writer = os.Stderr

func emitWidget(card any) {
	if !widgetsEnabled() {
		return
	}
	b, err := json.Marshal(card)
	if err != nil {
		return
	}
	fmt.Fprintf(widgetOut, "%s%s\n", widgetPrefix, b)
}

// isoDate turns "24.09.2026" into "2026-09-24".
func isoDate(ddmmyyyy string) string {
	t, err := time.Parse("02.01.2006", ddmmyyyy)
	if err != nil {
		return ddmmyyyy
	}
	return t.Format("2006-01-02")
}

// pad2 turns "8:05" into "08:05".
func pad2(hm string) string {
	if len(hm) == 4 && hm[1] == ':' {
		return "0" + hm
	}
	return hm
}

// ---------------------------------------------------------------------------
// train.journeys (shared with the interregional skill)
// ---------------------------------------------------------------------------

type journeysCard struct {
	Type     string    `json:"type"`
	Source   string    `json:"source"` // "cfr"
	From     string    `json:"from"`
	To       string    `json:"to"`
	Date     string    `json:"date"` // ISO
	Journeys []journey `json:"journeys"`
}

type journey struct {
	Dep         string       `json:"dep"` // local ISO date-time
	Arr         string       `json:"arr"`
	From        string       `json:"from"`
	To          string       `json:"to"`
	DurationMin int          `json:"duration_min"`
	Changes     int          `json:"changes"`
	PriceLei    *float64     `json:"price_lei,omitempty"`
	Legs        []journeyLeg `json:"legs"`
}

type journeyLeg struct {
	Rank     string `json:"rank"`
	Number   string `json:"number"`
	Operator string `json:"operator,omitempty"`
	From     string `json:"from,omitempty"`
	To       string `json:"to,omitempty"`
	Dep      string `json:"dep,omitempty"`
	Arr      string `json:"arr,omitempty"`
	DelayMin *int   `json:"delay_min,omitempty"` // measured departure delay
}

var durationRe = regexp.MustCompile(`(?:(\d+)\s*zi\pL*)?\s*(?:(\d+)\s*or\pL*)?\s*(?:(\d+)\s*min)?`)

// durationMin reads the site's "2 ore 27 min" / "1 oră" / "45 min".
func durationMin(s string) int {
	m := durationRe.FindStringSubmatch(s)
	if m == nil {
		return 0
	}
	n := func(i int) int { v, _ := strconv.Atoi(m[i]); return v }
	return n(1)*1440 + n(2)*60 + n(3)
}

func trimSeconds(iso string) string {
	if len(iso) >= 16 {
		return iso[:16]
	}
	return iso
}

// journeyOf needs the itinerary's stops, so build it before --summary drops them.
func journeyOf(it itinerary, date string) journey {
	j := journey{
		Dep:         isoDate(date) + "T" + pad2(it.Departure.Time),
		Arr:         isoDate(date) + "T" + pad2(it.Arrival.Time),
		From:        it.Departure.Station,
		To:          it.Arrival.Station,
		DurationMin: durationMin(it.Duration),
		Changes:     max(len(it.Trains)-1, 0),
	}
	if it.Fares != nil {
		j.PriceLei = it.Fares.TotalRon
	}
	operator := map[string]routeTrain{}
	for _, t := range it.Trains {
		operator[t.Number] = t
	}
	// One leg per run of stops with the same train number.
	for i := 0; i < len(it.Stops); {
		k := i
		for k+1 < len(it.Stops) && it.Stops[k+1].TrainNumber == it.Stops[i].TrainNumber {
			k++
		}
		first, last := it.Stops[i], it.Stops[k]
		l := journeyLeg{
			Rank: first.TrainRank, Number: first.TrainNumber, Operator: operator[first.TrainNumber].Operator,
			From: first.Station, To: last.Station, Dep: trimSeconds(first.Departure), Arr: trimSeconds(last.Arrival),
		}
		if first.DepartureDelayIsReal && first.DepartureDelayMin != nil {
			l.DelayMin = first.DepartureDelayMin
		}
		j.Legs = append(j.Legs, l)
		i = k + 1
	}
	if len(j.Legs) == 0 {
		for _, t := range it.Trains {
			j.Legs = append(j.Legs, journeyLeg{Rank: t.Rank, Number: t.Number, Operator: t.Operator})
		}
	} else {
		j.Dep, j.Arr = j.Legs[0].Dep, j.Legs[len(j.Legs)-1].Arr
	}
	return j
}

// ---------------------------------------------------------------------------
// train.board
// ---------------------------------------------------------------------------

type boardCard struct {
	Type       string     `json:"type"`
	Station    string     `json:"station"`
	Date       string     `json:"date"`
	Departures []boardRow `json:"departures"`
	Arrivals   []boardRow `json:"arrivals"`
	MoreDep    int        `json:"more_departures,omitempty"`
	MoreArr    int        `json:"more_arrivals,omitempty"`
}

type boardRow struct {
	Time     string `json:"time"`
	Rank     string `json:"rank"`
	Train    string `json:"train"`
	Station  string `json:"station"` // destination (departures) or origin (arrivals)
	Operator string `json:"operator,omitempty"`
	Platform string `json:"platform,omitempty"`
	OnTime   bool   `json:"on_time,omitempty"`
	DelayMin *int   `json:"delay_min,omitempty"`
}

const boardCardRows = 40

// upcoming drops the trains the site marks as already gone.
func upcoming(entries []boardEntry) []boardEntry {
	var out []boardEntry
	for _, e := range entries {
		if !e.Hidden {
			out = append(out, e)
		}
	}
	return out
}

func boardRows(entries []boardEntry, limit int) ([]boardRow, int) {
	rows := []boardRow{}
	for _, e := range entries[:min(limit, len(entries))] {
		rows = append(rows, boardRow{
			Time: pad2(e.Time), Rank: e.Rank, Train: e.Train, Station: e.Station, Operator: e.Operator,
			Platform: e.Platform, OnTime: e.Status == "on time", DelayMin: e.DelayMin,
		})
	}
	return rows, max(len(entries)-limit, 0)
}

func boardCardOf(b board) boardCard {
	c := boardCard{Type: "train.board", Station: b.Station, Date: isoDate(b.Date)}
	c.Departures, c.MoreDep = boardRows(upcoming(b.Departures), boardCardRows)
	c.Arrivals, c.MoreArr = boardRows(upcoming(b.Arrivals), boardCardRows)
	return c
}

// ---------------------------------------------------------------------------
// train.timetable
// ---------------------------------------------------------------------------

type timetableCard struct {
	Type        string          `json:"type"`
	Rank        string          `json:"rank"`
	Number      string          `json:"number"`
	Operator    string          `json:"operator,omitempty"`
	Date        string          `json:"date"`
	Origin      string          `json:"origin,omitempty"`
	Destination string          `json:"destination,omitempty"`
	Name        string          `json:"name,omitempty"`
	Live        *timetableLive  `json:"live,omitempty"`
	Stops       []timetableStop `json:"stops"`
}

type timetableLive struct {
	Tracking   bool     `json:"tracking"` // false: no circulation data right now
	DelayMin   *int     `json:"delay_min,omitempty"`
	ReportTime string   `json:"report_time,omitempty"`
	Between    []string `json:"between,omitempty"` // [from, to] station names
	Passing    string   `json:"passing,omitempty"`
	Text       string   `json:"text,omitempty"`
}

type timetableStop struct {
	Station  string `json:"station"`
	Arr      string `json:"arr,omitempty"`
	Dep      string `json:"dep,omitempty"`
	Km       *int   `json:"km,omitempty"`
	Platform string `json:"platform,omitempty"`
	DelayMin *int   `json:"delay_min,omitempty"`
	Note     string `json:"note,omitempty"`
}

const maxTimetableCards = 3

func splitBetween(s string) []string {
	if a, b, ok := strings.Cut(s, " - "); ok {
		return []string{strings.TrimSpace(a), strings.TrimSpace(b)}
	}
	return nil
}

func timetableCardOf(t *trainTimetable, b trainBranch) timetableCard {
	c := timetableCard{
		Type: "train.timetable", Rank: t.Rank, Number: t.Train, Operator: t.Operator,
		Date: isoDate(t.Date), Origin: b.Origin, Destination: b.Destination, Name: b.Name,
		Stops: []timetableStop{},
	}
	for _, s := range b.Stops {
		c.Stops = append(c.Stops, timetableStop{
			Station: s.Station, Arr: pad2(s.Arrival.get()), Dep: pad2(s.Departure.get()),
			Km: s.Km, Platform: s.Platform, DelayMin: s.DelayMin, Note: s.Note,
		})
	}
	if l := b.Live; l != nil {
		c.Live = &timetableLive{
			Tracking: l.DelayMin != nil || l.BetweenStations != "" || l.ReportTime != "",
			DelayMin: l.DelayMin, ReportTime: l.ReportTime, Between: splitBetween(l.BetweenStations), Text: l.Text,
		}
	}
	return c
}

func (s liveStatus) timetableLive() *timetableLive {
	return &timetableLive{
		Tracking: s.Live, DelayMin: s.DelayMin, ReportTime: s.ReportTime,
		Between: splitBetween(s.BetweenStations), Passing: s.PassingStation, Text: firstNonEmpty(s.Text, s.Message),
	}
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}
