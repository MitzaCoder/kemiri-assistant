package main

import (
	"errors"
	"fmt"
	"os"
	"strings"
	"time"
)

func cmdCart(o opts) error {
	sub := o.arg(0)
	rest := opts{pos: o.pos[min(1, len(o.pos)):], flags: o.flags, set: o.set}
	switch sub {
	case "new":
		return cmdCartNew(rest)
	case "passengers":
		return cmdCartPassengers(rest)
	case "seats":
		return cmdCartSeats(rest)
	case "show":
		return cmdCartShow(rest)
	case "status":
		return cmdCartStatus()
	case "order":
		return cmdCartOrder(rest)
	case "pay":
		return cmdCartPay(rest)
	case "release":
		return cmdCartRelease()
	case "clear":
		return cmdCartClear()
	case "":
		return fail(exitUsage, "usage: irc cart <new|passengers|seats|show|status|order|pay|release|clear>")
	default:
		return fail(exitUsage, "unknown cart subcommand %q", sub)
	}
}

func cmdCartNew(o opts) error {
	if len(o.pos) < 2 {
		return fail(exitUsage, "usage: irc cart new <from> <to> [date] --train N [--class 1|2]")
	}
	date, err := parseDate(o.arg(2))
	if err != nil {
		return err
	}
	l, err := legFor(o, date)
	if err != nil {
		return err
	}
	class, err := o.int("class", defaultClassOf(l))
	if err != nil {
		return err
	}
	if err := checkClass(l, class); err != nil {
		return err
	}
	c := &cart{
		Created: time.Now(), From: l.From, To: l.To, Date: date,
		Legs: []cartLeg{{leg: l, Class: class}},
	}
	if err := c.checkSellable(); err != nil {
		return err
	}
	if err := c.save(); err != nil {
		return err
	}
	return emitCart(c, "cart created")
}

func checkClass(l leg, class int) error {
	var have []string
	for _, c := range l.Classes {
		have = append(have, fmt.Sprint(c.Class))
		if c.Class == class {
			if !c.Available {
				return fail(exitNoData, "class %d is not available on train %s", class, l.Train)
			}
			return nil
		}
	}
	return fail(exitUsage, "train %s has no class %d (has: %s)", l.Train, class, strings.Join(have, ", "))
}

func cmdCartPassengers(o opts) error {
	c, err := loadCart()
	if err != nil {
		return err
	}
	if err := c.mutable(); err != nil {
		return err
	}
	if len(o.pos) == 0 {
		return fail(exitUsage, `usage: irc cart passengers "Ion Popescu" ["Ana Popescu:copii" …]`)
	}
	discounts, err := fetchDiscounts()
	if err != nil {
		return err
	}
	ps, err := parsePassengers(o.pos, discounts)
	if err != nil {
		return err
	}
	c.Passengers = ps
	for i := range c.Legs { // seat count must match passenger count
		c.Legs[i].SeatRefs, c.Legs[i].SeatIDs = nil, nil
	}
	if err := c.save(); err != nil {
		return err
	}
	return emitCart(c, fmt.Sprintf("%d passenger(s) set", len(ps)))
}

func cmdCartSeats(o opts) error {
	c, err := loadCart()
	if err != nil {
		return err
	}
	if err := c.mutable(); err != nil {
		return err
	}
	if len(c.Passengers) == 0 {
		return fail(exitUsage, "add passengers first: `irc cart passengers …`")
	}
	if len(o.pos) == 0 {
		return fail(exitUsage, "usage: irc cart seats <car/number> [<car/number> …] [--train N]")
	}
	i, err := c.legIndex(o.get("train", ""))
	if err != nil {
		return err
	}
	l := &c.Legs[i]
	if !l.SeatMap {
		return fail(exitUsage, "train %s has free seating — no seats to choose", l.Train)
	}
	if len(o.pos) != len(c.Passengers) {
		return fail(exitUsage, "got %d seats for %d passengers — pass one seat per passenger, in order",
			len(o.pos), len(c.Passengers))
	}
	cars, err := loadSeats(l.leg)
	if err != nil {
		return err
	}
	var refs []string
	var ids []int
	seen := map[int]bool{}
	for _, ref := range o.pos {
		s, err := findSeat(cars, ref)
		if err != nil {
			return err
		}
		if !s.Free {
			return fail(exitNoData, "seat %s is already taken — pick another", s.Ref)
		}
		if s.Class != l.Class {
			return fail(exitUsage, "seat %s is class %d but the cart is class %d", s.Ref, s.Class, l.Class)
		}
		if seen[s.ID] {
			return fail(exitUsage, "seat %s given twice", s.Ref)
		}
		seen[s.ID] = true
		refs, ids = append(refs, s.Ref), append(ids, s.ID)
	}
	l.SeatRefs, l.SeatIDs = refs, ids
	for j := range c.Passengers {
		if i == 0 {
			c.Passengers[j].SeatRef = refs[j]
		}
	}
	if err := c.save(); err != nil {
		return err
	}
	return emitCart(c, fmt.Sprintf("seats %s held for train %s (not yet reserved)", strings.Join(refs, ", "), l.Train))
}

// mutable refuses edits once the order exists server-side.
func (c *cart) mutable() error {
	if c.OrderID != 0 {
		return fail(exitUsage, "order %d already created — `irc cart clear` to start over", c.OrderID)
	}
	return nil
}

func cmdCartShow(o opts) error {
	c, err := loadCart()
	if err != nil {
		return err
	}
	out, err := cartView(c)
	if err != nil {
		return err
	}
	emitCartCard(c)
	return emit(out)
}

func cartView(c *cart) (map[string]any, error) {
	out := map[string]any{
		"status": c.status(), "summary": c.summaryLine(),
		"from": c.From, "to": c.To, "date": c.Date,
		"legs": c.Legs, "passengers": c.Passengers,
		"next_step": c.nextStep(),
	}
	if len(c.Passengers) > 0 {
		fares, total, err := c.fares()
		if err != nil {
			return nil, err
		}
		out["fares"] = fares
		out["fare_total_lei"] = total
		if c.seatsNeeded() {
			out["note"] = "seat reservation fees are added by the operator when the order is created"
		}
	}
	if c.OrderID != 0 {
		out["order_id"] = c.OrderID
		out["amount_lei"] = c.Amount
		out["ticket_ids"] = c.TicketIDs
		if len(c.Reservations) > 0 {
			out["reservations"] = c.Reservations
		}
	}
	if !c.PaidAt.IsZero() {
		out["paid_at"] = c.PaidAt.In(bucharest).Format("2006-01-02 15:04")
	}
	return out, nil
}

func emitCart(c *cart, message string) error {
	out, err := cartView(c)
	if err != nil {
		return err
	}
	out["message"] = message
	return emit(out)
}

func cmdCartStatus() error {
	c, err := loadCart()
	if err != nil {
		return err
	}
	out := map[string]any{"order_id": c.OrderID, "amount_lei": c.Amount}
	if c.OrderID != 0 {
		d, err := fetchOrderDetail(c.OrderID)
		if err != nil {
			out["server_error"] = err.Error()
		} else {
			out["server_status"], out["server_total_lei"], out["seats"] = d.Status, d.Total, d.Seats
			if d.Status == "Paid" && c.PaidAt.IsZero() {
				c.PaidAt = time.Now()
				if err := c.save(); err != nil {
					return err
				}
			}
		}
	}
	out["status"], out["summary"], out["next_step"] = c.status(), c.summaryLine(), c.nextStep()
	emitCartCard(c)
	return emit(out)
}

func cmdCartClear() error {
	c, err := loadCart()
	if err != nil {
		return err
	}
	warn := ""
	if c.OrderID != 0 && c.PaidAt.IsZero() {
		warn = fmt.Sprintf("order %d was created but not paid; it expires on its own, "+
			"and any seat holds lapse after %d minutes", c.OrderID, reservationMinutes)
	}
	if err := os.Remove(cartPath()); err != nil && !os.IsNotExist(err) {
		return err
	}
	return emit(map[string]any{"cleared": true, "warning": warn})
}

// cmdCartRelease gives the held seats back right away instead of waiting
// for the hold to lapse. The unpaid order itself has no delete endpoint; it
// expires on its own.
func cmdCartRelease() error {
	c, err := loadCart()
	if err != nil {
		return err
	}
	if !c.PaidAt.IsZero() || c.PaymentURL != "" {
		return fail(exitUsage, "payment already started for order %d — nothing to release here", c.OrderID)
	}
	if len(c.Reservations) == 0 {
		return fail(exitUsage, "no seat holds in the cart")
	}
	ids := make([]int, 0, len(c.Reservations))
	for _, r := range c.Reservations {
		ids = append(ids, r.ID)
	}
	allowedEffect = effectWrite
	body := map[string]any{"reservationIds": ids, "requestInfo": newRequestInfo("DeleteReservation")}
	if err := call("POST", "/reservations/delete", nil, body, true, nil); err != nil {
		if errDry(err) {
			return dryRunReport(c, "cart release")
		}
		return err
	}
	c.Reservations = nil
	if err := c.save(); err != nil {
		return err
	}
	emitCartCard(c)
	return emit(map[string]any{
		"released": ids, "order_id": c.OrderID,
		"note": "seats freed; the unpaid order lapses on its own — `irc cart clear` to start over",
	})
}

// ---- Creating the order (no charge) -------------------------------------

func cmdCartOrder(o opts) error {
	c, err := loadCart()
	if err != nil {
		return err
	}
	if c.OrderID != 0 {
		return fail(exitUsage, "order %d already exists for this cart (amount %.2f lei)", c.OrderID, c.Amount)
	}
	if len(c.Passengers) == 0 {
		return fail(exitUsage, "no passengers — `irc cart passengers …`")
	}
	if c.seatsNeeded() && !c.seatsChosen() {
		return fail(exitUsage, "this train needs a seat per passenger — `irc seats … --pick` then `irc cart seats …`")
	}
	if err := c.checkSellable(); err != nil {
		return err
	}
	_, fareTotal, err := c.fares()
	if err != nil {
		return err
	}

	// From here on the command may create server-side state, but still
	// cannot reach the payment API.
	allowedEffect = effectWrite

	resp, err := createOrder(c)
	if errDry(err) {
		return dryRunReport(c, "cart order")
	}
	if err != nil {
		return err
	}
	if resp.Order.OrderID == 0 {
		return fail(exitRemote, "the operator did not return an order id")
	}
	c.OrderID, c.OrderedAt = resp.Order.OrderID, time.Now()
	for _, t := range resp.Order.Tickets {
		c.TicketIDs = append(c.TicketIDs, t.TicketID)
	}
	_ = c.save() // persist before reserving, so the order id is never lost

	var warns []string
	if c.seatsNeeded() {
		if _, err := makeReservations(c); err != nil {
			warns = append(warns, "seats could not be reserved: "+err.Error())
		}
	}
	if err := recalculateOrder(c.OrderID); err != nil {
		warns = append(warns, "the server could not re-total the order: "+err.Error())
	}

	// The amount and the seats come from the server's record of the order,
	// never from local arithmetic: reservation fees are only known there.
	d, err := fetchOrderDetail(c.OrderID)
	if err != nil {
		_ = c.save()
		return fail(exitRemote, "order %d was created but its amount could not be read back (%v) — "+
			"do not pay it; `irc cart release` and start over", c.OrderID, err)
	}
	c.Amount, c.Reservations = d.Total, d.Seats
	if c.seatsNeeded() {
		if want := len(c.Passengers) * legsWithSeats(c); len(d.Seats) < want {
			warns = append(warns, fmt.Sprintf("%d of %d seats reserved — check `reservations`", len(d.Seats), want))
		}
		if got := heldRefs(d.Seats); !sameSet(got, wantedRefs(c)) {
			warns = append(warns, fmt.Sprintf("the operator assigned seats %s instead of %s",
				strings.Join(got, ","), strings.Join(wantedRefs(c), ",")))
		}
	}
	if err := c.save(); err != nil {
		return err
	}
	if c.Amount < fareTotal {
		return fail(exitRemote, "order %d totals %.2f lei, less than the fares (%.2f) — something is off; "+
			"do not pay it", c.OrderID, c.Amount, fareTotal)
	}

	token, err := confirmToken(c.OrderID, c.Amount)
	if err != nil {
		return err
	}
	out, err := cartView(c)
	if err != nil {
		return err
	}
	out["message"] = fmt.Sprintf("order %d created — NOT paid, nothing charged yet", c.OrderID)
	out["confirm_token"] = token
	out["pay_command"] = fmt.Sprintf("IRC_ALLOW_PAYMENT=1 irc cart pay --confirm %s", token)
	out["expires_note"] = fmt.Sprintf("seat holds last about %d minutes; after that the order lapses unpaid",
		reservationMinutes)
	emitCartCard(c)
	if len(warns) > 0 {
		out["warnings"] = warns
	}
	return emit(out)
}

// wantedRefs are the seats chosen in the cart, heldRefs those on the order.
func wantedRefs(c *cart) []string {
	var out []string
	for _, l := range c.Legs {
		out = append(out, l.SeatRefs...)
	}
	return out
}

func heldRefs(seats []heldSeat) []string {
	out := make([]string, 0, len(seats))
	for _, s := range seats {
		out = append(out, s.Ref)
	}
	return out
}

func sameSet(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	n := map[string]int{}
	for _, x := range a {
		n[x]++
	}
	for _, x := range b {
		if n[x]--; n[x] < 0 {
			return false
		}
	}
	return true
}

func legsWithSeats(c *cart) int {
	n := 0
	for _, l := range c.Legs {
		if l.SeatMap && len(l.SeatIDs) > 0 {
			n++
		}
	}
	return n
}

// ---- Handing over the payment page --------------------------------------

// emitCartCard shows the cart's own card: the operator's payment page once
// it exists, the order (a ticket) before that.
func emitCartCard(c *cart) {
	if c.PaymentURL != "" && c.PaidAt.IsZero() {
		emitWidget(paymentCardOf(c))
		return
	}
	emitWidget(ticketCardOf(c))
}

// cmdCartPay starts the payment session and hands the page to the user,
// who pays on it. Nothing is charged here, and no card data is ever read.
func cmdCartPay(o opts) error {
	c, err := loadCart()
	if err != nil {
		return err
	}
	if c.OrderID == 0 {
		return fail(exitUsage, "no order yet — `irc cart order` first")
	}
	if !c.PaidAt.IsZero() {
		return fail(exitUsage, "order %d is already paid", c.OrderID)
	}
	if c.Amount <= 0 {
		return fail(exitUsage, "order %d has no amount to pay", c.OrderID)
	}

	// Gate 1: the environment must opt in.
	if os.Getenv("IRC_ALLOW_PAYMENT") != "1" {
		return fail(exitGuard, "payment is disabled: set IRC_ALLOW_PAYMENT=1 to allow starting the payment page")
	}
	// Gate 2: a token bound to this order and this exact amount.
	want, err := confirmToken(c.OrderID, c.Amount)
	if err != nil {
		return err
	}
	if got := o.get("confirm", ""); got != want {
		return fail(exitGuard, "--confirm token missing or stale for order %d at %.2f lei "+
			"(the amount or order changed; re-read `irc cart show`)", c.OrderID, c.Amount)
	}
	// Gate 3: the server's own record must still show this amount, the seats
	// the user agreed to, and an unpaid order. Any doubt means no payment page.
	d, err := fetchOrderDetail(c.OrderID)
	if err != nil {
		return fail(exitGuard, "cannot confirm order %d with the server (%v) — not paying", c.OrderID, err)
	}
	if d.Status != "Created" {
		return fail(exitGuard, "order %d is %q on the server, not awaiting payment", c.OrderID, d.Status)
	}
	if d.Total != c.Amount {
		return fail(exitGuard, "amount changed server-side (%.2f → %.2f lei) — start over", c.Amount, d.Total)
	}
	if c.seatsNeeded() && !sameSet(heldRefs(d.Seats), wantedRefs(c)) {
		return fail(exitGuard, "the order no longer holds seats %s (released or expired) — start over",
			strings.Join(wantedRefs(c), ","))
	}
	if dryRun {
		return emit(map[string]any{
			"dry_run": true, "would_pay_lei": c.Amount, "order_id": c.OrderID, "sent": false,
		})
	}

	allowedEffect = effectPayment
	resp, err := startPayment(c.OrderID, c.Amount)
	if err != nil {
		return err
	}
	url := resp.NetopiaPayment.PaymentURL
	if url == "" {
		return fail(exitRemote, "the operator did not return a payment URL")
	}
	c.PaymentURL = url
	_ = c.save()

	out := map[string]any{
		"order_id": c.OrderID, "amount_lei": c.Amount,
		"payment_url": url,
		"message": "payment page ready — the user pays on it with their own card; " +
			"nothing is charged until they do",
		"next_step": "hand the payment page to the user (in the apps it is a card to tap); " +
			"when they are done run `irc cart status`",
	}
	emitCartCard(c)
	return emit(out)
}

// ---- Dry run ------------------------------------------------------------

func errDry(err error) bool { return errors.Is(err, errDryRun) }

func dryRunReport(c *cart, what string) error {
	return emit(map[string]any{
		"dry_run": true, "command": what, "sent": false,
		"summary": c.summaryLine(), "would_send": dryRunLog,
	})
}
