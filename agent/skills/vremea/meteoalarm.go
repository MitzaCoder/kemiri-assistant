package main

import (
	"encoding/json"
	"encoding/xml"
	"strconv"
	"strings"
)

// MeteoAlarm (EUMETNET) legacy Atom feed for Romania: an optional European
// cross-check of the ANM warnings.

type atomFeed struct {
	Entries []struct {
		Title      string   `xml:"title"`
		Event      string   `xml:"urn:oasis:names:tc:emergency:cap:1.2 event"`
		Severity   string   `xml:"urn:oasis:names:tc:emergency:cap:1.2 severity"`
		Areas      []string `xml:"urn:oasis:names:tc:emergency:cap:1.2 areaDesc"`
		Onset      string   `xml:"urn:oasis:names:tc:emergency:cap:1.2 onset"`
		Expires    string   `xml:"urn:oasis:names:tc:emergency:cap:1.2 expires"`
		Identifier string   `xml:"urn:oasis:names:tc:emergency:cap:1.2 identifier"`
	} `xml:"entry"`
}

type meteoalarmReport struct {
	Counts  alertCounts       `json:"counts"`
	Entries []meteoalarmEntry `json:"entries"`
	Error   string            `json:"-"`
}

type alertCounts struct {
	Yellow int `json:"galben"`
	Orange int `json:"portocaliu"`
	Red    int `json:"rosu"`
}

type meteoalarmEntry struct {
	Level    int      `json:"level"`
	Severity string   `json:"severity"`
	Areas    []string `json:"areas"`
	Onset    string   `json:"onset"`
	Expires  string   `json:"expires"`
	ID       string   `json:"id"`
}

func (r meteoalarmReport) MarshalJSON() ([]byte, error) {
	if r.Error != "" {
		return json.Marshal(map[string]string{"error": r.Error})
	}
	type plain meteoalarmReport
	return json.Marshal(plain(r))
}

// awarenessLevel reads the MeteoAlarm level (1 green … 4 red). The legacy feed
// states it as the title's leading color ("Orange Thunderstorm Warning …");
// older feeds used an "awareness_level=N; …" token in cap:event.
func awarenessLevel(title, event string) int {
	for _, part := range strings.Split(event, ",") {
		if v, ok := strings.CutPrefix(strings.TrimSpace(part), "awareness_level="); ok {
			if n, err := strconv.Atoi(strings.TrimSpace(strings.SplitN(v, ";", 2)[0])); err == nil {
				return n
			}
		}
	}
	color, _, _ := strings.Cut(strings.TrimSpace(title), " ")
	switch strings.ToLower(color) {
	case "yellow":
		return 2
	case "orange":
		return 3
	case "red":
		return 4
	}
	return 1
}

// buildMeteoalarm lists the yellow-or-worse entries; failures are reported in
// the result rather than failing the whole alerts command.
func buildMeteoalarm() *meteoalarmReport {
	body, err := httpGet(meteoalarmAtom)
	if err != nil {
		return &meteoalarmReport{Error: err.Error()}
	}
	return parseMeteoalarm(body)
}

func parseMeteoalarm(body []byte) *meteoalarmReport {
	var feed atomFeed
	if err := xml.Unmarshal(body, &feed); err != nil {
		return &meteoalarmReport{Error: "feed Atom invalid: " + err.Error()}
	}
	r := &meteoalarmReport{Entries: []meteoalarmEntry{}}
	for _, e := range feed.Entries {
		level := awarenessLevel(e.Title, e.Event)
		switch {
		case level < 2:
			continue
		case level == 3:
			r.Counts.Orange++
		case level >= 4:
			r.Counts.Red++
		default:
			r.Counts.Yellow++
		}
		areas := make([]string, len(e.Areas))
		for i, a := range e.Areas {
			areas[i] = strings.TrimSpace(a)
		}
		r.Entries = append(r.Entries, meteoalarmEntry{
			Level:    level,
			Severity: strings.TrimSpace(e.Severity),
			Areas:    areas,
			Onset:    strings.TrimSpace(e.Onset),
			Expires:  strings.TrimSpace(e.Expires),
			ID:       strings.TrimSpace(e.Identifier),
		})
	}
	return r
}
