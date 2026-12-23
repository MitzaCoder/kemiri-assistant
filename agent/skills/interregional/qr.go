package main

// The codes conductors scan. interregional.ro draws them itself, in its
// order history, from text it builds out of each ticket's fields (function
// `Qt` in the site's order dialog); nothing is fetched. irc builds the same
// text, so the web app and the Android app can draw the same codes, error
// correction level M as on the site:
//
//	ticket        {tabletId}T{ticketTabId}#IRC#{train}#{day}#{yy}#{dSirues}#{aSirues}#1#1#{class}/
//	extra ticket  {tabletId}E{extraTicketTabId}#IRC#…the same…
//	reservation   R#IRC#{train}#{day}#{yy}
//
// {day} is the day of the year as the site counts it: whole days since
// 31 December 00:00 local time, so a trip date at midnight in summer time
// counts one less (an hour short of the whole day). Copied as is, as the
// code must match what the site shows.

import (
	"encoding/json"
	"math"
	"strconv"
	"strings"
	"time"
)

// operatorCode is the site's `OTF` constant.
const operatorCode = "IRC"

// jsonText reads a JSON string or number as text: the API is not consistent.
type jsonText string

func (t *jsonText) UnmarshalJSON(b []byte) error {
	if string(b) == "null" {
		*t = ""
		return nil
	}
	var s string
	if err := json.Unmarshal(b, &s); err == nil {
		*t = jsonText(s)
		return nil
	}
	var n json.Number
	if err := json.Unmarshal(b, &n); err != nil {
		return err
	}
	*t = jsonText(n.String())
	return nil
}

// jsDate reads a date as JavaScript's `new Date(text)` does: date-time text
// without an offset is local time, a date alone is UTC.
func jsDate(text string) (time.Time, bool) {
	text = strings.TrimSpace(text)
	if len(text) == 10 {
		t, err := time.Parse("2006-01-02", text)
		return t, err == nil
	}
	for _, layout := range []string{time.RFC3339Nano, "2006-01-02T15:04:05.999999999Z07:00"} {
		if t, err := time.Parse(layout, text); err == nil {
			return t, true
		}
	}
	for _, layout := range []string{"2006-01-02T15:04:05.999999999", "2006-01-02T15:04"} {
		if t, err := time.ParseInLocation(layout, text, bucharest); err == nil {
			return t, true
		}
	}
	return time.Time{}, false
}

// siteDay is the day of the year and the year's last two digits, as the site
// computes them in Bucharest time.
func siteDay(t time.Time) (day, yy int) {
	local := t.In(bucharest)
	start := time.Date(local.Year(), time.January, 0, 0, 0, 0, 0, bucharest)
	day = int(math.Floor(float64(local.Sub(start).Milliseconds()) / 864e5))
	return day, local.Year() % 100
}

// trainOf is the train's number without its category ("16595 IR" → "16595").
func trainOf(trainNo string) string {
	number, _, _ := strings.Cut(strings.TrimSpace(trainNo), " ")
	return number
}

// historyTicket is a ticket (or an extra one) as the order history gives it.
type historyTicket struct {
	TicketID         int      `json:"ticketId"`
	TabletID         jsonText `json:"tabletId"`
	TicketTabID      jsonText `json:"ticketTabId"`
	ExtraTicketTabID jsonText `json:"extraTicketTabId"`
	TrainNo          string   `json:"trainNo"`
	Departure        string   `json:"departure"`
	Arrival          string   `json:"arrival"`
	DepartureTime    string   `json:"departureTime"`
	TripDate         string   `json:"tripDate"`
	ClassName        string   `json:"className"`
	FirstName        string   `json:"firstName"`
	LastName         string   `json:"lastName"`
	Serial           string   `json:"serial"`
	DSirues          jsonText `json:"dSirues"`
	ASirues          jsonText `json:"aSirues"`
	SellCancelID     *int     `json:"sellCancelId"`
	Reservations     []struct {
		ID    int     `json:"id"`
		Price float64 `json:"price"`
		Seat  struct {
			Number    string `json:"number"`
			CarNumber string `json:"carNumber"`
		} `json:"seat"`
	} `json:"reservations"`
}

// historyReservation is a seat reservation bought on its own.
type historyReservation struct {
	TrainNumber  string `json:"trainNumber"`
	TripDate     string `json:"tripDate"`
	SellCancelID *int   `json:"sellCancelId"`
}

// ticketQR is the text of a ticket's code; extra marks an extra ticket
// (a bike, a pet). Empty when a field it needs is missing.
func ticketQR(t historyTicket, extra bool) string {
	id := "T" + string(t.TicketTabID)
	if extra {
		id = "E" + string(t.ExtraTicketTabID)
	}
	date, ok := jsDate(t.TripDate)
	if !ok || t.TabletID == "" || len(id) < 2 || trainOf(t.TrainNo) == "" {
		return ""
	}
	day, yy := siteDay(date)
	return strings.Join([]string{
		string(t.TabletID) + id, operatorCode, trainOf(t.TrainNo),
		strconv.Itoa(day), strconv.Itoa(yy),
		string(t.DSirues), string(t.ASirues), "1", "1", t.ClassName + "/",
	}, "#")
}

// reservationQR is the text of a reservation's code; empty without a date or train.
func reservationQR(r historyReservation) string {
	date, ok := jsDate(r.TripDate)
	if !ok || trainOf(r.TrainNumber) == "" {
		return ""
	}
	day, yy := siteDay(date)
	return strings.Join([]string{"R", operatorCode, trainOf(r.TrainNumber), strconv.Itoa(day), strconv.Itoa(yy)}, "#")
}
