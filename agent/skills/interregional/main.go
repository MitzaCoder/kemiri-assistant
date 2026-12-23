// irc — CLI for Interregional Călători (interregional.ro): search trains,
// inspect seat maps, pick seats by rules, build an order and hand over the
// operator's payment page.
//
// Standard library only. It speaks the same LotusTicket web API as the
// site's Angular app; endpoints and constants were read from its bundle.
//
// Safety: every request passes through guard.go, which classifies calls as
// read/write/payment and blocks anything a command has not unlocked. See
// SKILL.md — "Money safety".
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata" // dates are Europe/Bucharest on any host
)

const version = "0.1.0"

// Exit codes.
const (
	exitUsage  = 1 // bad invocation
	exitRemote = 2 // HTTP/API failure
	exitNoData = 3 // nothing matches (station, train, seat)
	exitAuth   = 4 // login needed or rejected
	exitGuard  = 5 // blocked by the safety guard
)

type exitError struct {
	code int
	msg  string
}

func (e *exitError) Error() string { return e.msg }

func fail(code int, format string, a ...any) error {
	return &exitError{code, fmt.Sprintf(format, a...)}
}

var pretty bool

func emit(v any) error {
	enc := json.NewEncoder(os.Stdout)
	enc.SetEscapeHTML(false)
	if pretty {
		enc.SetIndent("", "  ")
	}
	return enc.Encode(v)
}

func urlValues(kv ...any) url.Values {
	v := url.Values{}
	for i := 0; i+1 < len(kv); i += 2 {
		v.Set(fmt.Sprint(kv[i]), fmt.Sprint(kv[i+1]))
	}
	return v
}

const usage = `irc — Interregional Călători (interregional.ro) tickets

Usage:
  irc <command> [args] [options]

Looking around (no account needed):
  stations [pattern]                 Stations this operator serves
  search <from> <to> [date]          Itineraries (date YYYY-MM-DD | today | tomorrow)
      --after HH:MM --before HH:MM   Filter by departure time
      --direct                       No changes
      --fares                        Include adult fares
  seats <from> <to> <date> --train N [--class 1|2]
      --map                          Draw the cars
      --pick                         Rank seats by the rules (below)
  discounts                          Passenger types (intreg, copii, …)

Seat rules:
      --count N --class 1|2 --arrangement <how>
      --require f,f   --prefer f,f (ranked)   --avoid f,f
      --cars 3,4      --avoid-cars 1
      --limit N
  features:     window, aisle, table, front, back, neighbour-free, end-row
  prefer also:  empty-cabin, car:N
  arrangements: together, side-by-side, face-to-face, same-row, same-cabin,
                same-car, any

Account:
  login                              Sign in and cache the token
  whoami                             Profile of the signed-in account
  orders [--from YYYY-MM-DD] [--to …]  Past orders and tickets

Buying (each step is separate, so you can check before continuing):
  cart new <from> <to> <date> --train N [--class 1|2]
  cart passengers "Ion Popescu" "Ana Popescu:copii"
  cart seats <ref> [<ref> …] [--train N]     Assign seats, one per passenger
  cart show                          What is in the cart and what it costs
  cart status                        State and the suggested next step
  cart order                         Create the order + hold seats (NO charge)
  cart release                       Give held seats back (order stays unpaid)
  cart pay --confirm <token>         Show the payment page (the user pays there)
  cart clear                         Throw the cart away

Money safety:
  Only 'cart pay' can reach the payment API, and it needs all of:
    - a --confirm token printed by 'cart order' for that exact amount
    - IRC_ALLOW_PAYMENT=1 in the environment
    - the server still showing the order unpaid, at that amount, with those seats
  The CLI never holds a card and never posts card data: it hands over the
  operator's payment page, and the user pays on it with their own card and
  the bank's 3-D Secure. In the Kemiri Assistant apps that page is a card they tap.
  --dry-run (or IRC_DRY_RUN=1) makes any command print the write requests
  it would send instead of sending them.

Options:
  --pretty  --dry-run  --version  --help
`

func main() {
	if json.NewDecoder(os.Stdin).Decode(&account) != nil || os.Getenv("IRC_STATE_DIR") == "" {
		fmt.Fprintln(os.Stderr, "Set Interregional in Settings → General → Skill accounts")
		os.Exit(exitAuth)
	}
	if err := run(os.Args[1:]); err != nil {
		if errors.Is(err, errDryRun) {
			os.Exit(0)
		}
		code := exitRemote
		var ee *exitError
		if errors.As(err, &ee) {
			code = ee.code
		}
		// The server accepts one error record, never stderr or runtime diagnostics.
		message := "Could not read or save the local train account state."
		if ee != nil {
			message = ee.msg
		}
		_ = emit(map[string]any{"error": message, "exit_code": code})
		os.Exit(code)
	}
}

// opts holds parsed flags; unknown flags are an error, not silently ignored.
type opts struct {
	pos   []string
	flags map[string]string
	set   map[string]bool
}

func (o opts) get(name, def string) string {
	if v, ok := o.flags[name]; ok {
		return v
	}
	return def
}

func (o opts) has(name string) bool { return o.set[name] }

func (o opts) int(name string, def int) (int, error) {
	v, ok := o.flags[name]
	if !ok || v == "" {
		return def, nil
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return 0, fail(exitUsage, "--%s: expected a number, got %q", name, v)
	}
	return n, nil
}

func (o opts) list(name string) []string {
	v := o.get(name, "")
	if v == "" {
		return nil
	}
	var out []string
	for _, p := range strings.Split(v, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

func (o opts) arg(i int) string {
	if i < len(o.pos) {
		return o.pos[i]
	}
	return ""
}

// boolFlags take no value.
var boolFlags = map[string]bool{
	"pretty": true, "dry-run": true, "direct": true,
	"fares": true, "map": true, "pick": true,
	"all": true, "help": true, "version": true, "force": true,
}

// valueFlags take the next word as their value. Only the flags listed here
// may do so: an unknown flag is an error, so it cannot swallow the word after
// it (e.g. a misspelled --after must not eat a positional station name).
var valueFlags = map[string]bool{
	"after": true, "before": true, "train": true, "class": true, "confirm": true,
	"count": true, "arrangement": true, "require": true,
	"prefer": true, "avoid": true, "cars": true, "avoid-cars": true,
	"limit": true, "from": true, "to": true,
}

func parseOpts(args []string) (opts, error) {
	o := opts{flags: map[string]string{}, set: map[string]bool{}}
	for i := 0; i < len(args); i++ {
		a := args[i]
		if !strings.HasPrefix(a, "--") {
			o.pos = append(o.pos, a)
			continue
		}
		name, val, hasVal := strings.Cut(strings.TrimPrefix(a, "--"), "=")
		switch {
		case boolFlags[name]:
			o.set[name], o.flags[name] = true, "true"
		case valueFlags[name]:
			if !hasVal {
				if i+1 >= len(args) {
					return o, fail(exitUsage, "--%s needs a value", name)
				}
				i++
				val = args[i]
			}
			o.set[name], o.flags[name] = true, val
		default:
			return o, fail(exitUsage, "unknown flag --%s", name)
		}
	}
	return o, nil
}

func run(args []string) error {
	if len(args) == 0 {
		fmt.Print(usage)
		return nil
	}
	cmd := args[0]
	o, err := parseOpts(args[1:])
	if err != nil {
		return err
	}
	pretty = o.has("pretty")

	dryRun = o.has("dry-run") || os.Getenv("IRC_DRY_RUN") == "1"

	switch cmd {
	case "-h", "--help", "help":
		fmt.Print(usage)
		return nil
	case "--version", "version":
		fmt.Println(version)
		return nil
	case "stations":
		return cmdStations(o)
	case "search":
		return cmdSearch(o)
	case "seats":
		return cmdSeats(o)
	case "discounts":
		return cmdDiscounts()
	case "login":
		return cmdLogin()
	case "whoami":
		return cmdWhoami()
	case "orders":
		return cmdOrders(o)
	case "cart":
		return cmdCart(o)
	default:
		return fail(exitUsage, "unknown command %q (try `irc help`)", cmd)
	}
}

// ---- Looking around -----------------------------------------------------

func cmdStations(o opts) error {
	all, err := stations()
	if err != nil {
		return err
	}
	m := matchStations(all, o.arg(0))
	return emit(map[string]any{"count": len(m), "stations": m})
}

// parseDate accepts YYYY-MM-DD, today, tomorrow, or +N days.
func parseDate(s string) (string, error) {
	now := time.Now().In(bucharest)
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "", "today", "azi":
		return now.Format("2006-01-02"), nil
	case "tomorrow", "maine", "mâine":
		return now.AddDate(0, 0, 1).Format("2006-01-02"), nil
	}
	if strings.HasPrefix(s, "+") {
		if n, err := strconv.Atoi(s[1:]); err == nil {
			return now.AddDate(0, 0, n).Format("2006-01-02"), nil
		}
	}
	t, err := time.ParseInLocation("2006-01-02", s, bucharest)
	if err != nil {
		return "", fail(exitUsage, "bad date %q — use YYYY-MM-DD, today, tomorrow or +N", s)
	}
	return t.Format("2006-01-02"), nil
}

func cmdSearch(o opts) error {
	if len(o.pos) < 2 {
		return fail(exitUsage, "usage: irc search <from> <to> [date]")
	}
	date, err := parseDate(o.arg(2))
	if err != nil {
		return err
	}
	so := searchOpts{
		after: o.get("after", ""), before: o.get("before", ""),
		train: o.get("train", ""), direct: o.has("direct"), fares: o.has("fares"),
	}
	from, to, its, err := search(o.arg(0), o.arg(1), date, so)
	if err != nil {
		return err
	}
	emitWidget(journeysCardOf(from.Name, to.Name, date, its))
	return emit(map[string]any{
		"from": from.Name, "to": to.Name, "date": date,
		"count": len(its), "itineraries": its,
		"note": "train_id and the leg fields feed `irc seats` and `irc cart new`",
	})
}

// legFor finds the leg of an itinerary search matching --train.
func legFor(o opts, date string) (leg, error) {
	train := o.get("train", "")
	if train == "" {
		return leg{}, fail(exitUsage, "--train <number> is required (see `irc search`)")
	}
	_, _, its, err := search(o.arg(0), o.arg(1), date, searchOpts{train: train})
	if err != nil {
		return leg{}, err
	}
	for _, it := range its {
		for _, l := range it.Legs {
			if l.Train == train {
				return l, nil
			}
		}
	}
	return leg{}, fail(exitNoData, "train %s does not run %s → %s on %s", train, o.arg(0), o.arg(1), date)
}

func cmdSeats(o opts) error {
	if len(o.pos) < 2 {
		return fail(exitUsage, "usage: irc seats <from> <to> [date] --train N")
	}
	date, err := parseDate(o.arg(2))
	if err != nil {
		return err
	}
	l, err := legFor(o, date)
	if err != nil {
		return err
	}
	cars, err := loadSeats(l)
	if err != nil {
		return err
	}
	out := map[string]any{
		"train": l.Train, "train_id": l.TrainID, "tier": l.Tier,
		"from": l.From, "to": l.To, "departs": l.Departs, "date": date,
	}
	if len(cars) == 0 {
		out["seat_map"] = false
		out["note"] = "no seat map: this train has free seating, no seat to choose"
		return emit(out)
	}
	computeCabinFree(cars)
	var summaries []carSummary
	for _, c := range cars {
		summaries = append(summaries, summarize(c, o.has("map")))
	}
	out["seat_map"], out["cars"] = true, summaries
	if o.has("map") {
		out["legend"] = mapLegend
	}
	if !o.has("pick") {
		emitWidget(seatsCardOf(l, cars, nil, nil))
	} else {
		r, err := rulesFromOpts(o, defaultClassOf(l))
		if err != nil {
			return err
		}
		cands, eligible := pick(cars, r)
		emitWidget(seatsCardOf(l, cars, cands, &r))
		out["rules"] = r
		out["eligible_seats"] = eligible
		out["candidates"] = cands
		if len(cands) == 0 {
			out["note"] = "nothing matches: relax --require/--arrangement, or try another train"
		} else {
			out["note"] = "pass the `seats` of your choice to `irc cart seats`"
		}
	}
	return emit(out)
}

func defaultClassOf(l leg) int {
	for _, c := range l.Classes {
		if c.Default {
			return c.Class
		}
	}
	return 2
}

func rulesFromOpts(o opts, defaultClass int) (rules, error) {
	var r rules
	var err error
	if o.has("count") {
		if r.Count, err = o.int("count", 1); err != nil {
			return r, err
		}
	}
	if o.has("class") {
		if r.Class, err = o.int("class", 0); err != nil {
			return r, err
		}
	}
	if o.has("arrangement") {
		r.Arrangement = o.get("arrangement", "")
	}
	if o.has("require") {
		r.Require = o.list("require")
	}
	if o.has("prefer") {
		r.Prefer = o.list("prefer")
	}
	if o.has("avoid") {
		r.Avoid = o.list("avoid")
	}
	if o.has("cars") {
		r.Cars = o.list("cars")
	}
	if o.has("avoid-cars") {
		r.AvoidCars = o.list("avoid-cars")
	}
	if o.has("limit") {
		if r.Limit, err = o.int("limit", 5); err != nil {
			return r, err
		}
	}
	return r, r.normalize(defaultClass)
}

func cmdDiscounts() error {
	d, err := fetchDiscounts()
	if err != nil {
		return err
	}
	return emit(map[string]any{"discounts": d,
		"note": "use as \"Name:discount\" in `irc cart passengers`, e.g. \"Ana Popescu:copii\""})
}

// ---- Account ------------------------------------------------------------

func cmdLogin() error {
	tc, err := login()
	if err != nil {
		return err
	}
	prof, err := fetchProfile()
	if err != nil {
		return err
	}
	return emit(map[string]any{
		"logged_in": true, "name": prof.Name,
		"token_expires": tc.AccessExpires.In(bucharest).Format("2006-01-02 15:04"),
	})
}

type profile struct {
	Name  string `json:"name"`
	Email string `json:"email"`
	Phone string `json:"phone"`
	ID    string `json:"id"`
}

func fetchProfile() (profile, error) {
	var r struct {
		Profile profile `json:"profile"`
	}
	err := call("GET", "/Customers/GetCustomer", nil, nil, true, &r)
	return r.Profile, err
}

func cmdWhoami() error {
	p, err := fetchProfile()
	if err != nil {
		return err
	}
	return emit(map[string]any{"name": p.Name})
}

func cmdOrders(o opts) error {
	now := time.Now().In(bucharest)
	from := o.get("from", now.AddDate(0, -6, 0).Format("2006-01-02"))
	to := o.get("to", now.AddDate(0, 6, 0).Format("2006-01-02"))
	orders, err := fetchOrders(from, to)
	if err != nil {
		return err
	}
	sort.Slice(orders, func(i, j int) bool { return orders[i].Date > orders[j].Date })
	if !o.has("all") && len(orders) > 20 {
		orders = orders[:20]
	}
	for i, t := range ticketCardsOfOrders(orders, maxTicketCards) {
		// The number comes only from this authenticated listing, never a tool argument.
		if widgetsEnabled() && orders[i].Paid && orders[i].upcoming(now) && t.OrderID > 0 {
			t.PDFBytes = orderPDF(t.OrderID)
		}
		emitWidget(t)
	}
	return emit(map[string]any{"from": from, "to": to, "count": len(orders), "orders": orders})
}
