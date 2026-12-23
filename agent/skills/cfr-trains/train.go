package main

import (
	"encoding/json"
	"fmt"
	"slices"
	"strconv"
	"strings"
)

// nullableString is a JSON field that can be absent, null or a string; the
// train timetable uses null for "no arrival" (origin) / "no departure" (terminus).
type nullableString struct {
	present bool
	value   *string
}

func null() nullableString            { return nullableString{present: true} }
func some(s string) nullableString    { return nullableString{present: true, value: &s} }
func (n nullableString) IsZero() bool { return !n.present }
func (n nullableString) get() string {
	if n.value == nil {
		return ""
	}
	return *n.value
}

func (n nullableString) MarshalJSON() ([]byte, error) {
	if n.value == nil {
		return []byte("null"), nil
	}
	return json.Marshal(*n.value)
}

type trainStop struct {
	Arrival     nullableString `json:"arrival,omitzero"`
	Departure   nullableString `json:"departure,omitzero"`
	Station     string         `json:"station,omitempty"`
	StationSlug string         `json:"stationSlug,omitempty"`
	Km          *int           `json:"km,omitempty"`
	Dwell       string         `json:"dwell,omitempty"`
	Platform    string         `json:"platform,omitempty"`
	DelayMin    *int           `json:"delayMin,omitempty"`
	Note        string         `json:"note,omitempty"`
}

type liveInfo struct {
	Text            string `json:"text"`
	DelayMin        *int   `json:"delayMin,omitempty"`
	ReportTime      string `json:"reportTime,omitempty"`
	BetweenStations string `json:"betweenStations,omitempty"`
}

type trainBranch struct {
	BranchCode        string      `json:"branchCode"`
	Stops             []trainStop `json:"stops"`
	Origin            string      `json:"origin,omitempty"`
	Destination       string      `json:"destination,omitempty"`
	Name              string      `json:"name,omitempty"`
	Live              *liveInfo   `json:"live,omitempty"`
	DepartureDateTime string      `json:"departureDateTime,omitempty"`
}

type trainTimetable struct {
	Train    string        `json:"train"`
	Date     string        `json:"date"`
	Running  bool          `json:"running"`
	Rank     string        `json:"rank"`
	Branches []trainBranch `json:"branches"`
	Operator string        `json:"operator,omitempty"`
}

type trainNotRunning struct {
	Train   string `json:"train"`
	Date    string `json:"date"`
	Running bool   `json:"running"`
	Message string `json:"message"`
}

// window returns up to n bytes of s from i, cut back to a rune boundary.
func window(s string, i, n int) string {
	return strings.ToValidUTF8(s[i:min(len(s), i+n)], "")
}

// atoiPtr parses a regex-validated number; nil when s is empty.
func atoiPtr(s string) *int {
	if s == "" {
		return nil
	}
	n, err := strconv.Atoi(s)
	if err != nil {
		return nil
	}
	return &n
}

const (
	delayPattern      = `(\d+)\s*min\s+întârziere`
	reportTimePattern = `Raportat la\s*(\d{1,2}:\d{2})`
	betweenPattern    = `între stațiile\s+(.+?)\.`
	rankPattern       = `span-train-category-[a-z]+">\s*([A-Z][A-Z\- ]*?)\s*</span>`
	stationPattern    = `<a href="/[^"]*Statie/([^"?]+)[^>]*>([^<]+)</a>`
	operatorPattern   = `Operat de\s+([^<\r\n]+)`
	platformPattern   = `linia\s*([0-9A-Za-z]+)`
	stopDelayPattern  = `\+\s*(\d+)\s*min`
)

func fetchTrainFrag(num, date, branch string) (string, error) {
	holder := siteURL("Tren/"+num) + "?Date=" + date
	if branch != "" {
		holder += "&SelectedBranchCode=" + branch
	}
	ck, err := confirmationKey(holder)
	if err != nil {
		return "", err
	}
	return postSearch(siteURL("Trains/TrainsResult"), append([]field{
		{"Date", date + " 0:00:00"},
		{"TrainRunningNumber", num},
		{"SelectedBranchCode", branch},
		{"ConfirmationKey", ck},
		{"IsSearchWanted", "False"},
	}, recaptcha...))
}

// parseLiveBlock reads the live paragraph: fa-stopwatch … (Raportat la HH:MM) … </p>.
func parseLiveBlock(branchHTML string) *liveInfo {
	a := strings.Index(branchHTML, "fa-stopwatch")
	if a < 0 {
		return nil
	}
	start := a
	if end := strings.Index(branchHTML[a:], "</i>"); end >= 0 {
		start = a + end + len("</i>")
	}
	text := clean(sliceFrom(branchHTML, start, "</p>"))
	return &liveInfo{
		Text:            text,
		DelayMin:        atoiPtr(firstCap(text, delayPattern)),
		ReportTime:      firstCap(text, reportTimePattern),
		BetweenStations: firstCap(text, betweenPattern),
	}
}

const stopItem = `<li class="list-group-item">`

func parseTrainStop(li string) trainStop {
	var stop trainStop
	times := captures(li, `text-1-3rem[^"]*">\s*(\d{1,2}:\d{2})`)
	switch {
	case len(times) >= 2:
		stop.Arrival, stop.Departure = some(times[0][0]), some(times[1][0])
	case len(times) == 1 && strings.Contains(li, "text-right"):
		stop.Arrival, stop.Departure = null(), some(times[0][0])
	case len(times) == 1:
		stop.Arrival, stop.Departure = some(times[0][0]), null()
	}
	if st := captures(li, stationPattern); len(st) > 0 {
		stop.Station, stop.StationSlug = clean(st[0][1]), st[0][0]
	}
	stop.Km = atoiPtr(firstCap(li, `km\s*(\d+)`))
	stop.Dwell = decodeEnt(firstCap(li, `col-md-3">\s*([^<]*?)\s*</div>`))
	stop.Platform = decodeEnt(firstCap(li, platformPattern))
	stop.DelayMin = atoiPtr(firstCap(li, stopDelayPattern))
	if ni := strings.Index(li, "fa-train"); ni >= 0 {
		stop.Note = clean(window(li, ni, 400))
	}
	return stop
}

func parseTrainBranch(branchHTML, code, date string) trainBranch {
	b := trainBranch{BranchCode: code, Stops: []trainStop{}}
	for rest := branchHTML; ; {
		i := strings.Index(rest, stopItem)
		if i < 0 {
			break
		}
		rest = rest[i+len(stopItem):]
		end := strings.Index(rest, stopItem)
		if end < 0 {
			end = strings.Index(rest, "</ul>")
		}
		if end < 0 {
			end = len(rest)
		}
		if stop := parseTrainStop(rest[:end]); stop != (trainStop{}) {
			b.Stops = append(b.Stops, stop)
		}
		rest = rest[end:]
	}

	// Origin/destination from "<h4>Parcurs tren X–Y</h4>" (en dash).
	if pi := strings.Index(branchHTML, "Parcurs tren"); pi >= 0 {
		h4 := clean(sliceFrom(branchHTML, pi, "</h4>"))
		if origin, dest, ok := strings.Cut(h4, "–"); ok {
			b.Origin = strings.TrimSpace(strings.Replace(origin, "Parcurs tren", "", 1))
			b.Destination = strings.TrimSpace(dest)
		}
	}
	// Train name from the "Alte info tren" section.
	if ai := strings.Index(branchHTML, "Alte info tren"); ai >= 0 {
		if h := strings.Index(branchHTML[ai:], "</h4>"); h >= 0 {
			if name := clean(sliceFrom(branchHTML, ai+h, "</div>")); name != "" && name != "Alte info tren" {
				b.Name = name
			}
		}
	}
	b.Live = parseLiveBlock(branchHTML) // only present while running
	// GetBasicData wants the branch's first-station departure.
	if len(b.Stops) > 0 && b.Stops[0].Departure.value != nil {
		b.DepartureDateTime = fmt.Sprintf("%s %s:00", date, b.Stops[0].Departure.get())
	}
	return b
}

// parseTrainResult returns the timetable, or a not-running notice.
func parseTrainResult(frag, num, date string) (*trainTimetable, *trainNotRunning) {
	if text := clean(frag); strings.Contains(text, "nu circulă") || strings.Contains(text, "nu circula") {
		return nil, &trainNotRunning{Train: num, Date: date, Message: truncRunes(text, 200)}
	}
	var codes []string
	for _, c := range captures(frag, `id="div-stations-branch-(\d+)"`) {
		if !slices.Contains(codes, c[0]) {
			codes = append(codes, c[0])
		}
	}
	t := &trainTimetable{
		Train: num, Date: date, Running: true,
		Rank:     decodeEnt(firstCap(frag, rankPattern)),
		Branches: []trainBranch{},
		Operator: squash(firstCap(frag, operatorPattern)),
	}
	for k, code := range codes {
		a := strings.Index(frag, `id="div-stations-branch-`+code+`"`)
		end := len(frag)
		if k+1 < len(codes) {
			if n := strings.Index(frag[a+1:], "div-stations-branch-"+codes[k+1]); n >= 0 {
				end = a + 1 + n
			}
		}
		t.Branches = append(t.Branches, parseTrainBranch(frag[a:end], code, date))
	}
	return t, nil
}

func cmdTrain(num, date, branch string) error {
	frag, err := fetchTrainFrag(num, date, branch)
	if err != nil {
		return err
	}
	if rawDump {
		return dumpRaw(frag)
	}
	t, notRunning := parseTrainResult(frag, num, date)
	if t == nil {
		return emitNotRunning(notRunning)
	}
	for _, b := range t.Branches[:min(len(t.Branches), maxTimetableCards)] {
		emitWidget(timetableCardOf(t, b))
	}
	if brief {
		briefTrain(briefOut, t)
		return nil
	}
	return emit(t)
}

func emitNotRunning(n *trainNotRunning) error {
	if brief {
		fmt.Fprintf(briefOut, "Train %s does not run on %s: %s\n", n.Train, n.Date, n.Message)
		return nil
	}
	return emit(n)
}

type liveStatus struct {
	Train             string `json:"train"`
	Date              string `json:"date"`
	BranchCode        string `json:"branchCode"`
	DepartureDateTime string `json:"departureDateTime"`
	Live              bool   `json:"live"`
	Message           string `json:"message,omitempty"`
	Text              string `json:"text,omitempty"`
	DelayMin          *int   `json:"delayMin,omitempty"`
	ReportTime        string `json:"reportTime,omitempty"`
	BetweenStations   string `json:"betweenStations,omitempty"`
	PassingStation    string `json:"passingStation,omitempty"`
}

func cmdLive(num, date, branch string) error {
	frag, err := fetchTrainFrag(num, date, branch)
	if err != nil {
		return err
	}
	if rawDump {
		return dumpRaw(frag)
	}
	t, notRunning := parseTrainResult(frag, num, date)
	if t == nil {
		return emitNotRunning(notRunning)
	}
	if len(t.Branches) == 0 {
		return fail(exitNoData, "no branches found for train %s on %s", num, date)
	}

	// Pick a branch: explicit > first with live data > first.
	chosen := -1
	for i, b := range t.Branches {
		if (branch != "" && b.BranchCode == branch) || (branch == "" && b.Live != nil) {
			chosen = i
			break
		}
	}
	if chosen < 0 {
		chosen = 0
	}
	b := t.Branches[chosen]
	if b.DepartureDateTime == "" {
		return fail(exitNoData, "could not resolve branch first-departure time for live status")
	}

	body, err := postSearch(apiURL("Trains/GetBasicData"), append([]field{
		{"DepartureDateTime", b.DepartureDateTime},
		{"RunningNumber", num},
		{"BranchCode", b.BranchCode},
	}, recaptcha...))
	if err != nil {
		return err
	}
	text := clean(body)
	s := liveStatus{Train: num, Date: date, BranchCode: b.BranchCode, DepartureDateTime: b.DepartureDateTime}
	if strings.Contains(text, "nu are date din circulație") {
		s.Message = text
	} else {
		s.Live = true
		s.Text = text
		s.DelayMin = atoiPtr(firstCap(text, delayPattern))
		s.ReportTime = firstCap(text, reportTimePattern)
		s.BetweenStations = firstCap(text, betweenPattern)
		s.PassingStation = firstCap(text, `trecerea fără oprire prin\s+(.+?)\s+\(`)
	}
	card := timetableCardOf(t, b)
	card.Live = s.timetableLive()
	emitWidget(card)
	if brief {
		briefLive(briefOut, s)
		return nil
	}
	return emit(s)
}
