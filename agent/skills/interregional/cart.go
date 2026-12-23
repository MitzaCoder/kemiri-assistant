package main

// The cart is a local file describing an intended purchase. Nothing in it
// exists server-side until `cart order`; no money moves until the user pays
// on the operator's payment page. It exists so the agent can build a
// purchase in steps, show it to the user and resume later.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

type passenger struct {
	FirstName  string `json:"first_name"`
	LastName   string `json:"last_name"`
	DiscountID int    `json:"discount_id"`    // 1 = intreg (adult), 5 = copii
	Discount   string `json:"discount"`       // name, for display
	SeatRef    string `json:"seat,omitempty"` // "car/number", per leg below
}

// cartLeg is one train ride of the trip, with the seats chosen for it.
type cartLeg struct {
	leg
	Class    int      `json:"class"`
	SeatRefs []string `json:"seat_refs,omitempty"` // one per passenger, in order
	SeatIDs  []int    `json:"seat_ids,omitempty"`
}

type cart struct {
	Version    int         `json:"version"`
	Created    time.Time   `json:"created"`
	From       string      `json:"from"`
	To         string      `json:"to"`
	Date       string      `json:"date"`
	Legs       []cartLeg   `json:"legs"`
	Passengers []passenger `json:"passengers"`

	// Filled in by `cart order` / `cart pay`.
	OrderID      int        `json:"order_id,omitempty"`
	OrderedAt    time.Time  `json:"ordered_at,omitempty"`
	TicketIDs    []int      `json:"ticket_ids,omitempty"`
	Reservations []heldSeat `json:"reservations,omitempty"`
	Amount       float64    `json:"amount_lei,omitempty"`
	PaymentURL   string     `json:"payment_url,omitempty"`
	PaidAt       time.Time  `json:"paid_at,omitempty"`
}

func cartPath() string {
	if p := os.Getenv("IRC_CART"); p != "" {
		return p
	}
	return filepath.Join(stateDir(), "cart.json")
}

func loadCart() (*cart, error) {
	raw, err := os.ReadFile(cartPath())
	if err != nil {
		if os.IsNotExist(err) {
			return nil, fail(exitUsage, "no cart yet — start one with `irc cart new …`")
		}
		return nil, err
	}
	var c cart
	if err := json.Unmarshal(raw, &c); err != nil {
		return nil, fail(exitUsage, "cart %s: %v", cartPath(), err)
	}
	return &c, nil
}

func (c *cart) save() error {
	c.Version = 1
	return writePrivateJSON(cartPath(), c)
}

// totalDue is the sum the order will cost: fares plus seat reservations.
func (c *cart) fares() (fares []fareLine, total float64, err error) {
	fc := fareCache{}
	for _, l := range c.Legs {
		for _, p := range c.Passengers {
			price, err := fc.lookup(l.leg, l.Class, p.DiscountID)
			if err != nil {
				return nil, 0, err
			}
			fares = append(fares, fareLine{
				Train: l.Train, Passenger: strings.TrimSpace(p.FirstName + " " + p.LastName),
				Discount: p.Discount, Class: l.Class, Fare: price.Income, PriceID: price.PriceID,
			})
			total += price.Income
		}
	}
	return fares, round2(total), nil
}

type fareLine struct {
	Train     string  `json:"train"`
	Passenger string  `json:"passenger"`
	Discount  string  `json:"discount"`
	Class     int     `json:"class"`
	Fare      float64 `json:"fare_lei"`
	PriceID   int     `json:"-"`
}

func round2(f float64) float64 { return float64(int(f*100+0.5)) / 100 }

// status is the human-readable state of the cart.
func (c *cart) status() string {
	switch {
	case !c.PaidAt.IsZero():
		return "paid"
	case c.PaymentURL != "":
		return "payment page ready"
	case c.OrderID != 0 && c.seatsNeeded() && len(c.Reservations) == 0:
		return "ordered, seats released"
	case c.OrderID != 0:
		return "ordered (unpaid)"
	case len(c.Passengers) == 0:
		return "needs passengers" // seats come after, one per passenger
	case c.seatsNeeded() && !c.seatsChosen():
		return "needs seats"
	}
	return "ready to order"
}

func (c *cart) seatsNeeded() bool {
	for _, l := range c.Legs {
		if l.SeatMap {
			return true
		}
	}
	return false
}

func (c *cart) seatsChosen() bool {
	for _, l := range c.Legs {
		if l.SeatMap && len(l.SeatIDs) != len(c.Passengers) {
			return false
		}
	}
	return len(c.Passengers) > 0
}

// nextStep tells the agent what to do next — the CLI is meant to be driven
// one decision at a time.
func (c *cart) nextStep() string {
	switch {
	case !c.PaidAt.IsZero():
		return "done: `irc orders` shows the paid order"
	case c.PaymentURL != "":
		return "the user pays on the payment page; when they are done run `irc cart status`"
	case c.OrderID != 0 && c.seatsNeeded() && len(c.Reservations) == 0:
		return "the seats were given back; `irc cart clear` and build the cart again"
	case c.OrderID != 0:
		return "ask the user, then `irc cart pay --confirm <token>` hands them the payment page — " +
			"or `irc cart release` to give the seats back"
	case len(c.Passengers) == 0:
		return "add passengers with `irc cart passengers \"Name\" …`"
	case c.seatsNeeded() && !c.seatsChosen():
		return "choose seats: `irc seats --pick` then `irc cart seats <ref> …`"
	}
	return "review with `irc cart show`, then `irc cart order` to create the (unpaid) order"
}

// legIndex resolves a leg by train number, or the only leg.
func (c *cart) legIndex(train string) (int, error) {
	if train == "" {
		if len(c.Legs) == 1 {
			return 0, nil
		}
		var ns []string
		for _, l := range c.Legs {
			ns = append(ns, l.Train)
		}
		return 0, fail(exitUsage, "this trip has %d legs (%s) — pass --train <number>", len(c.Legs), strings.Join(ns, ", "))
	}
	for i, l := range c.Legs {
		if l.Train == train {
			return i, nil
		}
	}
	return 0, fail(exitUsage, "no leg with train %q in the cart", train)
}

// departure is when the first leg leaves.
func (c *cart) departure() time.Time {
	if len(c.Legs) == 0 {
		return time.Time{}
	}
	return c.Legs[0].depTime()
}

// checkSellable refuses trips too close to departure (the site's own rule).
func (c *cart) checkSellable() error {
	dep := c.departure()
	if dep.IsZero() {
		return nil
	}
	if until := time.Until(dep); until < minMinutesToBuy*time.Minute {
		return fail(exitUsage, "train leaves at %s (in %s) — sales close %d minutes before departure",
			fmtLocal(dep), fmtDuration(until), minMinutesToBuy)
	}
	return nil
}

func parsePassengers(specs []string, discounts []apiDiscount) ([]passenger, error) {
	byName := map[string]apiDiscount{}
	for _, d := range discounts {
		byName[strings.ToLower(d.Name)] = d
	}
	var out []passenger
	for _, spec := range specs {
		name, disc, hasDisc := strings.Cut(spec, ":")
		name = strings.TrimSpace(name)
		if name == "" {
			return nil, fail(exitUsage, "empty passenger name in %q", spec)
		}
		d := byName["intreg"]
		if hasDisc {
			disc = strings.ToLower(strings.TrimSpace(disc))
			got, ok := byName[disc]
			if !ok {
				var names []string
				for _, x := range discounts {
					names = append(names, x.Name)
				}
				sort.Strings(names)
				return nil, fail(exitUsage, "unknown discount %q (available: %s)", disc, strings.Join(names, ", "))
			}
			d = got
		}
		first, last, _ := strings.Cut(name, " ")
		out = append(out, passenger{FirstName: first, LastName: strings.TrimSpace(last), DiscountID: d.ID, Discount: d.Name})
	}
	if len(out) > maxTickets {
		return nil, fail(exitUsage, "at most %d passengers per order", maxTickets)
	}
	return out, nil
}

func (c *cart) summaryLine() string {
	var b strings.Builder
	fmt.Fprintf(&b, "%s → %s on %s", c.From, c.To, c.Date)
	for _, l := range c.Legs {
		fmt.Fprintf(&b, " | %s %s %s→%s", l.Tier, l.Train, l.Departs[11:], l.Arrives[11:])
		if len(l.SeatRefs) > 0 {
			fmt.Fprintf(&b, " seats %s", strings.Join(l.SeatRefs, ","))
		}
	}
	return b.String()
}
