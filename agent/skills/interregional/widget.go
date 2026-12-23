package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"sort"
	"strings"
	"time"
)

// Widgets for the Kemiri Assistant web app. When KEMIRI_ASSISTANT_WIDGETS=1 (the web app sets it
// for the commands its agent runs), each card is printed on stderr as
//
//	@@kemiri-assistant-widget {"type":"train.seats",...}
//
// The web app removes these lines before the model sees the output and draws
// the JSON as cards. stderr keeps stdout valid JSON. Cards only display data:
// they never carry the confirm token or the pay command, and no card details
// exist here at all. The payment card carries the operator's payment page,
// which the user opens and pays on themselves.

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

// isoLocal turns the CLI's "2026-09-25 07:30" into "2026-09-25T07:30".
func isoLocal(s string) string { return strings.Replace(s, " ", "T", 1) }

// rankOf is the short train category the web app colors badges by.
func rankOf(tier string) string {
	switch strings.ToLower(tier) {
	case "interregio":
		return "IR"
	case "regio express":
		return "R-E"
	case "regio":
		return "R"
	}
	return tier
}

// ---------------------------------------------------------------------------
// train.journeys (same card as the cfr skill's `routes`)
// ---------------------------------------------------------------------------

type journeysCard struct {
	Type     string    `json:"type"`
	Source   string    `json:"source"` // "interregional"
	From     string    `json:"from"`
	To       string    `json:"to"`
	Date     string    `json:"date"`
	Journeys []journey `json:"journeys"`
}

type journey struct {
	Dep         string       `json:"dep"`
	Arr         string       `json:"arr"`
	From        string       `json:"from"`
	To          string       `json:"to"`
	DurationMin int          `json:"duration_min"`
	Changes     int          `json:"changes"`
	PriceLei    *float64     `json:"price_lei,omitempty"` // one adult, default classes, excl. seat fees
	Legs        []journeyLeg `json:"legs"`
}

type journeyLeg struct {
	Rank     string `json:"rank"`
	Number   string `json:"number"`
	Operator string `json:"operator"`
	From     string `json:"from"`
	To       string `json:"to"`
	Dep      string `json:"dep"`
	Arr      string `json:"arr"`
	Seats    bool   `json:"seat_choice"` // a seat is chosen at purchase
}

func journeysCardOf(from, to, date string, its []itinerary) journeysCard {
	c := journeysCard{Type: "train.journeys", Source: "interregional", From: from, To: to, Date: date, Journeys: []journey{}}
	for _, it := range its {
		j := journey{
			Dep: isoLocal(it.Departs), Arr: isoLocal(it.Arrives), Changes: it.Changes,
			DurationMin: int(parseLocal(it.Arrives).Sub(parseLocal(it.Departs)).Minutes()),
		}
		if it.FullFare > 0 {
			j.PriceLei = &it.FullFare
		}
		for _, l := range it.Legs {
			j.Legs = append(j.Legs, journeyLeg{
				Rank: rankOf(l.Tier), Number: l.Train, Operator: "Interregional Călători",
				From: l.From, To: l.To, Dep: isoLocal(l.Departs), Arr: isoLocal(l.Arrives), Seats: l.SeatMap,
			})
		}
		if len(it.Legs) > 0 {
			j.From, j.To = it.Legs[0].From, it.Legs[len(it.Legs)-1].To
		}
		c.Journeys = append(c.Journeys, j)
	}
	return c
}

// ---------------------------------------------------------------------------
// train.seats
// ---------------------------------------------------------------------------

type seatsCard struct {
	Type        string           `json:"type"`
	Train       string           `json:"train"`
	Rank        string           `json:"rank"`
	From        string           `json:"from"`
	To          string           `json:"to"`
	Departs     string           `json:"departs"`
	Class       int              `json:"class,omitempty"` // the class the rules asked for
	Cars        []seatsCar       `json:"cars"`
	Candidates  []seatsCandidate `json:"candidates,omitempty"`
	Arrangement string           `json:"arrangement,omitempty"`
}

// seatsCar lists seats as [number, row, col, flags, cabin] to keep sessions
// small: a train is ~400 seats. Columns 1-2 are one side, 3-4 the other.
type seatsCar struct {
	Car     string  `json:"car"`
	Classes []int   `json:"classes"`
	Free    int     `json:"free"`
	Total   int     `json:"total"`
	Seats   [][]any `json:"seats"`
}

// Seat flags in seatsCar.Seats.
const (
	seatFree = 1 << iota
	seatWindow
	seatTable
	seatFacesFront // faces the front of the car (row 1 end), not the direction of travel
	seatFirstClass
)

type seatsCandidate struct {
	Rank        int      `json:"rank"`
	Score       int      `json:"score"`
	Seats       []string `json:"seats"`
	Car         string   `json:"car"`
	Arrangement string   `json:"arrangement"`
	Unmet       []string `json:"unmet,omitempty"`
}

func seatsCardOf(l leg, cars []car, cands []candidate, r *rules) seatsCard {
	c := seatsCard{
		Type: "train.seats", Train: l.Train, Rank: rankOf(l.Tier),
		From: l.From, To: l.To, Departs: isoLocal(l.Departs), Cars: []seatsCar{},
	}
	if r != nil {
		c.Class, c.Arrangement = r.Class, r.Arrangement
	}
	for _, cr := range cars {
		s := summarize(cr, false)
		sc := seatsCar{Car: cr.Number, Classes: s.Classes, Free: s.Free, Total: s.Total}
		for _, st := range cr.Seats {
			flags := 0
			for _, f := range []struct {
				on  bool
				bit int
			}{{st.Free, seatFree}, {st.Window, seatWindow}, {st.Table, seatTable}, {st.CarFront, seatFacesFront}, {st.Class == 1, seatFirstClass}} {
				if f.on {
					flags |= f.bit
				}
			}
			sc.Seats = append(sc.Seats, []any{st.Number, st.Row, st.Col, flags, st.Cabin})
		}
		c.Cars = append(c.Cars, sc)
	}
	sort.SliceStable(c.Cars, func(i, j int) bool { return atoi(c.Cars[i].Car) < atoi(c.Cars[j].Car) })
	for _, cd := range cands {
		c.Candidates = append(c.Candidates, seatsCandidate{
			Rank: cd.Rank, Score: cd.Score, Seats: cd.Seats, Car: cd.Car, Arrangement: cd.Arrangement, Unmet: cd.Unmet,
		})
	}
	return c
}

// ---------------------------------------------------------------------------
// train.ticket
// ---------------------------------------------------------------------------

type ticketCard struct {
	// Private connector channel only. The server replaces these bytes with
	// a media reference before pi receives any output. Never a file path.
	PDFBytes   []byte            `json:"pdf_bytes,omitempty"`
	Type       string            `json:"type"`
	Stage      string            `json:"stage"`  // draft, held, released, paying, paid, canceled
	Status     string            `json:"status"` // the CLI's own words
	OrderID    int               `json:"order_id,omitempty"`
	From       string            `json:"from"`
	To         string            `json:"to"`
	Date       string            `json:"date"`
	Legs       []ticketLeg       `json:"legs"`
	Passengers []ticketPassenger `json:"passengers"`
	FareTotal  *float64          `json:"fare_total_lei,omitempty"` // before seat fees
	Amount     *float64          `json:"amount_lei,omitempty"`     // the operator's total
	HoldUntil  string            `json:"hold_until,omitempty"`     // local ISO with seconds; the seat hold lapses then
	PaidAt     string            `json:"paid_at,omitempty"`
	// Paid orders only: bikes, pets and the like, and seats bought on their own, each with its code.
	Extras       []ticketCode `json:"extras,omitempty"`
	Reservations []ticketCode `json:"reservations,omitempty"`
}

// ticketCode is something with its own code to scan: an extra ticket or a reservation.
type ticketCode struct {
	Train       string `json:"train"`
	Dep         string `json:"dep,omitempty"`
	Description string `json:"description,omitempty"`
	QR          string `json:"qr"`
}

type ticketLeg struct {
	Rank  string   `json:"rank,omitempty"` // unknown for past orders
	Train string   `json:"train"`
	From  string   `json:"from"`
	To    string   `json:"to"`
	Dep   string   `json:"dep"`
	Arr   string   `json:"arr,omitempty"`
	Class string   `json:"class,omitempty"`
	Seats []string `json:"seats,omitempty"`
}

type ticketPassenger struct {
	Name     string `json:"name"`
	Discount string `json:"discount,omitempty"`
	Seat     string `json:"seat,omitempty"`
	Serial   string `json:"serial,omitempty"`
	// The train this ticket is for, when the order has more than one.
	Train string `json:"train,omitempty"`
	// The code the conductor scans, as the site draws it (qr.go); paid orders only.
	QR string `json:"qr,omitempty"`
}

func stageOf(status string) string {
	switch status {
	case "paid":
		return "paid"
	case "payment page ready":
		return "paying"
	case "ordered (unpaid)":
		return "held"
	case "ordered, seats released":
		return "released"
	}
	return "draft"
}

func ticketCardOf(c *cart) ticketCard {
	t := ticketCard{
		Type: "train.ticket", Status: c.status(), Stage: stageOf(c.status()), OrderID: c.OrderID,
		From: c.From, To: c.To, Date: c.Date, Legs: []ticketLeg{}, Passengers: []ticketPassenger{},
	}
	for _, l := range c.Legs {
		t.Legs = append(t.Legs, ticketLeg{
			Rank: rankOf(l.Tier), Train: l.Train, From: l.From, To: l.To,
			Dep: isoLocal(l.Departs), Arr: isoLocal(l.Arrives), Class: fmt.Sprint(l.Class), Seats: l.SeatRefs,
		})
	}
	for i, p := range c.Passengers {
		tp := ticketPassenger{Name: strings.TrimSpace(p.FirstName + " " + p.LastName), Discount: p.Discount}
		if len(c.Legs) == 1 && i < len(c.Legs[0].SeatRefs) {
			tp.Seat = c.Legs[0].SeatRefs[i]
		}
		t.Passengers = append(t.Passengers, tp)
	}
	if len(c.Passengers) > 0 {
		if _, total, err := c.fares(); err == nil {
			t.FareTotal = &total
		}
	}
	if c.OrderID != 0 {
		t.Amount = &c.Amount
		if t.Stage == "held" && !c.OrderedAt.IsZero() {
			t.HoldUntil = c.OrderedAt.Add(reservationMinutes * time.Minute).In(bucharest).Format("2006-01-02T15:04:05")
		}
	}
	if !c.PaidAt.IsZero() {
		t.PaidAt = c.PaidAt.In(bucharest).Format("2006-01-02T15:04")
	}
	return t
}

const maxTicketCards = 5

// ---------------------------------------------------------------------------
// train.payment: the operator's payment page, for the user to tap
// ---------------------------------------------------------------------------

// paymentCard is the page the user pays on: the amount and the order are the
// server's, and tapping it opens the Netopia page, where the browser's saved
// card and the bank's 3-D Secure do the rest. The CLI never sees a card.
type paymentCard struct {
	Type      string      `json:"type"`
	OrderID   int         `json:"order_id"`
	From      string      `json:"from"`
	To        string      `json:"to"`
	Date      string      `json:"date"`
	Legs      []ticketLeg `json:"legs"`
	Amount    float64     `json:"amount_lei"`
	HoldUntil string      `json:"hold_until,omitempty"` // the seats are only kept until then
	URL       string      `json:"url"`
}

func paymentCardOf(c *cart) paymentCard {
	p := paymentCard{
		Type: "train.payment", OrderID: c.OrderID, From: c.From, To: c.To, Date: c.Date,
		Legs: []ticketLeg{}, Amount: c.Amount, URL: c.PaymentURL,
	}
	for _, l := range c.Legs {
		p.Legs = append(p.Legs, ticketLeg{
			Rank: rankOf(l.Tier), Train: l.Train, From: l.From, To: l.To,
			Dep: isoLocal(l.Departs), Arr: isoLocal(l.Arrives), Class: fmt.Sprint(l.Class), Seats: l.SeatRefs,
		})
	}
	if !c.OrderedAt.IsZero() {
		p.HoldUntil = c.OrderedAt.Add(reservationMinutes * time.Minute).In(bucharest).Format("2006-01-02T15:04:05")
	}
	return p
}

// ticketCardsOfOrders turns `irc orders` into one ticket per order.
func ticketCardsOfOrders(orders []orderSummary, limit int) []ticketCard {
	var out []ticketCard
	for _, o := range orders[:min(limit, len(orders))] {
		stage := map[string]string{"paid": "paid", "created": "held", "canceled": "canceled", "cancelled": "canceled"}[strings.ToLower(o.Status)]
		t := ticketCard{
			Type: "train.ticket", Stage: firstNonEmpty(stage, "draft"), Status: o.Status, OrderID: o.OrderID,
			Legs: []ticketLeg{}, Passengers: []ticketPassenger{}, Amount: &o.Total,
		}
		byTrain := map[string]int{}
		for _, trip := range o.Trips {
			i, ok := byTrain[trip.Train]
			if !ok {
				i = len(t.Legs)
				byTrain[trip.Train] = i
				t.Legs = append(t.Legs, ticketLeg{Train: trip.Train, From: trip.From, To: trip.To, Dep: isoLocal(trip.Departs), Class: trip.Class})
			}
			if trip.Seat != "" {
				t.Legs[i].Seats = append(t.Legs[i].Seats, trip.Seat)
			}
			t.Passengers = append(t.Passengers, ticketPassenger{Name: trip.Passenger, Seat: trip.Seat, Serial: trip.Serial, Train: trip.Train, QR: trip.QR})
		}
		if len(t.Legs) < 2 {
			for i := range t.Passengers {
				t.Passengers[i].Train = ""
			}
		}
		for _, e := range o.Extras {
			if e.QR != "" {
				t.Extras = append(t.Extras, ticketCode{Train: e.Train, Dep: isoLocal(e.Departs), Description: e.Description, QR: e.QR})
			}
		}
		for _, r := range o.Reservations {
			if r.QR != "" {
				t.Reservations = append(t.Reservations, ticketCode{Train: r.Train, Dep: isoLocal(r.Departs), QR: r.QR})
			}
		}

		if len(t.Legs) > 0 {
			t.From, t.To = t.Legs[0].From, t.Legs[len(t.Legs)-1].To
			t.Date = t.Legs[0].Dep[:min(10, len(t.Legs[0].Dep))]
		}
		out = append(out, t)
	}
	return out
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}
