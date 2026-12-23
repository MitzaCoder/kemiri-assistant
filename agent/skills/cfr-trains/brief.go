package main

import (
	"fmt"
	"io"
	"os"
	"strings"
)

// --brief: a few lines of plain text instead of JSON, for agents answering a
// person. A station board is ~75 KB of JSON and a route search without
// --summary ~20 KB; the brief forms are a few hundred bytes. JSON stays the
// default because it is what filters (`| jq`) and scripts need.

var brief bool

var briefOut io.Writer = os.Stdout

const briefBoardRows = 12

func fmtDuration(min int) string {
	if min <= 0 {
		return "?"
	}
	return fmt.Sprintf("%dh%02d", min/60, min%60)
}

func hm(iso string) string {
	if len(iso) >= 16 {
		return iso[11:16]
	}
	return iso
}

func delayTag(d *int) string {
	switch {
	case d == nil:
		return ""
	case *d == 0:
		return " (la timp)"
	}
	return fmt.Sprintf(" (+%d min)", *d)
}

func briefRoutes(w io.Writer, q routesQuery, js []journey) {
	fmt.Fprintf(w, "%s → %s, %s: %d options\n", q.From, q.To, q.Date, len(js))
	for i, j := range js {
		changes := "direct"
		switch {
		case j.Changes == 1:
			changes = "1 change"
		case j.Changes > 1:
			changes = fmt.Sprintf("%d changes", j.Changes)
		}
		fmt.Fprintf(w, "%d. %s→%s (%s) %s:", i+1, hm(j.Dep), hm(j.Arr), fmtDuration(j.DurationMin), changes)
		for k, l := range j.Legs {
			if k > 0 {
				fmt.Fprint(w, " ·")
			}
			fmt.Fprintf(w, " %s %s", l.Rank, l.Number)
			if j.Changes > 0 && l.From != "" {
				fmt.Fprintf(w, " %s %s→%s %s", l.From, hm(l.Dep), l.To, hm(l.Arr))
			}
			fmt.Fprint(w, delayTag(l.DelayMin))
		}
		if len(j.Legs) == 1 && j.Legs[0].Operator != "" {
			fmt.Fprintf(w, " (%s)", j.Legs[0].Operator)
		}
		if j.PriceLei != nil {
			fmt.Fprintf(w, " · %.2f lei", *j.PriceLei)
		}
		fmt.Fprintln(w)
	}
}

func briefBoard(w io.Writer, b board) {
	for _, part := range []struct {
		title, arrow string
		entries      []boardEntry
	}{
		{"Plecări", "→", upcoming(b.Departures)},
		{"Sosiri", "←", upcoming(b.Arrivals)},
	} {
		fmt.Fprintf(w, "%s %s, %s (next %d of %d):\n", part.title, b.Station, b.Date,
			min(briefBoardRows, len(part.entries)), len(part.entries))
		for _, e := range part.entries[:min(briefBoardRows, len(part.entries))] {
			fmt.Fprintf(w, "  %s %s %s %s %s", pad2(e.Time), e.Rank, e.Train, part.arrow, e.Station)
			if e.Platform != "" {
				fmt.Fprintf(w, " · linia %s", e.Platform)
			}
			if e.DelayMin != nil && *e.DelayMin > 0 {
				fmt.Fprintf(w, " · +%d min", *e.DelayMin)
			}
			fmt.Fprintln(w)
		}
	}
}

func briefTrain(w io.Writer, t *trainTimetable) {
	for _, b := range t.Branches {
		first, last := trainStop{}, trainStop{}
		if len(b.Stops) > 0 {
			first, last = b.Stops[0], b.Stops[len(b.Stops)-1]
		}
		fmt.Fprintf(w, "%s %s", t.Rank, t.Train)
		if t.Operator != "" {
			fmt.Fprintf(w, ", %s", t.Operator)
		}
		fmt.Fprintf(w, ", %s: %s %s → %s %s, %d stops", t.Date,
			first.Station, pad2(first.Departure.get()), last.Station, pad2(last.Arrival.get()), len(b.Stops))
		if last.Km != nil {
			fmt.Fprintf(w, ", %d km", *last.Km)
		}
		fmt.Fprintln(w)
		if b.Live != nil && b.Live.Text != "" {
			fmt.Fprintln(w, "Live:", b.Live.Text)
		}
		var stops []string
		for _, s := range b.Stops {
			at := s.Departure.get()
			if at == "" {
				at = s.Arrival.get()
			}
			stop := s.Station + " " + pad2(at)
			if s.DelayMin != nil && *s.DelayMin > 0 {
				stop += fmt.Sprintf(" +%d", *s.DelayMin)
			}
			stops = append(stops, stop)
		}
		fmt.Fprintln(w, "Stops:", strings.Join(stops, " · "))
	}
}

func briefLive(w io.Writer, s liveStatus) {
	fmt.Fprintf(w, "Train %s, %s: %s\n", s.Train, s.Date, firstNonEmpty(s.Text, s.Message))
}
