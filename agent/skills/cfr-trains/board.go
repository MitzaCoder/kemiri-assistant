package main

import (
	"regexp"
	"strconv"
	"strings"
	"time"
)

type boardEntry struct {
	Time        string `json:"time,omitempty"`
	Station     string `json:"station,omitempty"`
	StationSlug string `json:"stationSlug,omitempty"`
	Rank        string `json:"rank,omitempty"`
	Train       string `json:"train,omitempty"`
	TrainDate   string `json:"trainDate,omitempty"`
	Operator    string `json:"operator,omitempty"`
	Status      string `json:"status,omitempty"` // "on time" | "delayed"
	DelayMin    *int   `json:"delayMin,omitempty"`
	Platform    string `json:"platform,omitempty"`
	Direction   string `json:"direction,omitempty"`
	Dwell       string `json:"dwell,omitempty"`
	Hidden      bool   `json:"hidden,omitempty"` // trains before "now"
}

type board struct {
	Station    string       `json:"station"`
	Date       string       `json:"date"`
	Departures []boardEntry `json:"departures"`
	Arrivals   []boardEntry `json:"arrivals"`
}

// indexAny returns the first index of any of the (entity-encoded or plain)
// spellings of a label, or -1.
func indexAny(s string, spellings ...string) int {
	for _, sp := range spellings {
		if i := strings.Index(s, sp); i >= 0 {
			return i
		}
	}
	return -1
}

func parseBoardEntry(li string) boardEntry {
	e := boardEntry{Time: firstCap(li, `>\s*(\d{1,2}:\d{2})\s*<`)}
	if st := captures(li, stationPattern); len(st) > 0 {
		e.Station, e.StationSlug = clean(st[0][1]), st[0][0]
	}
	e.Rank = decodeEnt(firstCap(li, rankPattern))
	if tn := captures(li, `/[a-z]{2}-[A-Z]{2}/Tren/(\d+)\?Date=([\d.]+)`); len(tn) > 0 {
		e.Train, e.TrainDate = tn[0][0], tn[0][1]
	}
	e.Operator = decodeEnt(firstCap(li, `img-train-operator"[^>]*alt="([^"]*)"`))
	if strings.Contains(li, "la timp") {
		e.Status = "on time"
	} else if d := atoiPtr(firstCap(li, stopDelayPattern)); d != nil {
		e.Status, e.DelayMin = "delayed", d
	}
	e.Platform = decodeEnt(firstCap(li, platformPattern))
	if i := indexAny(li, "Direc&#x21B;ia:", "Direcția:"); i >= 0 {
		e.Direction = strings.TrimSpace(strings.ReplaceAll(clean(window(li, i, 400)), "Direcția:", ""))
	}
	if i := max(strings.Index(li, "Sta&#x21B;ionare:"), strings.Index(li, "Staționare:")); i >= 0 {
		d := strings.ReplaceAll(clean(window(li, i, 300)), "Staționare:", "")
		e.Dwell = strings.TrimSpace(strings.ReplaceAll(d, "<", ""))
	}
	return e
}

// markPast sets Hidden on the trains of today's board that have already
// left (arrived), counting their delay. The site cannot tell us: every row
// carries its "not-displayed" class and the page's script picks what to show.
// Rows run from about midnight to just past the next midnight, so a time
// earlier than the row before it belongs to the next day.
func markPast(entries []boardEntry, date string, now time.Time) {
	if date != now.Format("02.01.2006") {
		return
	}
	nowMin := now.Hour()*60 + now.Minute()
	prev, day := -1, 0
	for i := range entries {
		t := hhmmToMin(entries[i].Time)
		if t < 0 {
			continue
		}
		if prev >= 0 && t < prev-12*60 {
			day = 1440
		}
		prev = t
		at := t + day
		if d := entries[i].DelayMin; d != nil {
			at += *d
		}
		entries[i].Hidden = at < nowMin
	}
}

// boardEntries splits a board section into its <li id="{mark}N"> entries.
func boardEntries(seg, mark string) []boardEntry {
	out := []boardEntry{}
	starts := matchStarts(seg, `id="`+regexp.QuoteMeta(mark)+`\d+">`)
	for k, s := range starts {
		end := len(seg)
		if k+1 < len(starts) {
			end = starts[k+1]
		}
		out = append(out, parseBoardEntry(seg[s:end]))
	}
	return out
}

func cmdBoard(station, date string) error {
	slug := slugify(station)
	ck, err := confirmationKey(siteURL("Statie/"+slug) + "?Date=" + date)
	if err != nil {
		return err
	}
	frag, err := postSearch(siteURL("Stations/StationsResult"), append([]field{
		{"Date", date + " 0:00:00"},
		{"StationName", slug},
		{"ConfirmationKey", ck},
		{"IsSearchWanted", "False"},
	}, recaptcha...))
	if err != nil {
		return err
	}
	if rawDump {
		return dumpRaw(frag)
	}

	b := board{Station: slug, Date: date}
	if sn := firstCap(frag[:min(len(frag), 6000)], `color-blue">([^<]+)</span>\s*în`); sn != "" {
		b.Station = decodeEnt(sn)
	}
	dep := indexAny(frag, "Plec&#x103;ri &#xEE;n direc&#x21B;ia", "Plecări în direcția")
	arr := indexAny(frag, "Sosiri din direc&#x21B;ia", "Sosiri din direcția")
	var depSeg, arrSeg string
	if dep >= 0 {
		depSeg = frag[dep:]
		if arr > dep {
			depSeg = frag[dep:arr]
		}
	}
	if arr >= 0 {
		arrSeg = sliceFrom(frag, arr, "<footer", `class="footer"`)
	}
	b.Departures = boardEntries(depSeg, "li-train-departures-")
	b.Arrivals = boardEntries(arrSeg, "li-train-arrivals-")
	now := time.Now().In(romania)
	markPast(b.Departures, date, now)
	markPast(b.Arrivals, date, now)
	emitWidget(boardCardOf(b))
	if brief {
		briefBoard(briefOut, b)
		return nil
	}
	return emit(b)
}

type liveTrain struct {
	Number     string   `json:"number"`
	Rank       string   `json:"rank,omitempty"`
	Latitude   *float64 `json:"latitude,omitempty"`
	Longitude  *float64 `json:"longitude,omitempty"`
	Bearing    *float64 `json:"bearing,omitempty"`
	DelayMin   *int     `json:"delayMin,omitempty"`
	ReportTime string   `json:"reportTime,omitempty"`
	Date       string   `json:"date,omitempty"`
	Estimated  bool     `json:"estimated"`
}

func floatPtr(s string) *float64 {
	v, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return nil
	}
	return &v
}

func cmdLiveMap() error {
	html, err := httpGet(siteURL("Trains/LoadMapPartial"))
	if err != nil {
		return err
	}
	if rawDump {
		return dumpRaw(html)
	}
	trains := []liveTrain{}
	for _, ch := range allBetween(html, "var icon=L.svgIcon({", "searchMarkers[") {
		number := firstCap(ch, `dominant-baseline="middle">(\d+)</tspan>`)
		if number == "" {
			continue
		}
		trains = append(trains, liveTrain{
			Number:     number,
			Rank:       decodeEnt(firstCap(ch, `fill="red"[^>]*>([A-Z][A-Z\-]*?)</tspan>`)),
			Latitude:   floatPtr(firstCap(ch, `theoreticalGpsPositionLatitude\s*=\s*(-?[\d.]+)`)),
			Longitude:  floatPtr(firstCap(ch, `theoreticalGpsPositionLongitude\s*=\s*(-?[\d.]+)`)),
			Bearing:    floatPtr(firstCap(ch, `bearing:\s*(-?[\d.]+)`)),
			DelayMin:   atoiPtr(firstCap(ch, `<b>\s*(\d+)\s*min`)),
			ReportTime: firstCap(ch, `de la\s*(\d{1,2}:\d{2})`),
			Date:       firstCap(ch, `TrainRunningNumber=\d+&amp;Date=([\d.]+)`),
			Estimated:  strings.Contains(ch, "ESTIMAT"),
		})
	}
	return emit(struct {
		Count  int         `json:"count"`
		Trains []liveTrain `json:"trains"`
	}{len(trains), trains})
}
