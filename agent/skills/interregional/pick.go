package main

// Seat rules: turn a set of hard requirements and ranked soft preferences
// into a short, explained list of seat groups to choose from.

import (
	"fmt"
	"sort"
	"strings"
)

type rules struct {
	Count       int      `json:"count"`       // seats wanted (one per passenger)
	Class       int      `json:"class"`       // 1 or 2; 0 = the train's default class
	Arrangement string   `json:"arrangement"` // see arrangements
	Require     []string `json:"require"`     // every seat must have these features
	Prefer      []string `json:"prefer"`      // soft, most important first
	Avoid       []string `json:"avoid"`       // soft: features to stay away from
	Cars        []string `json:"cars"`        // only these cars
	AvoidCars   []string `json:"avoid_cars"`  // never these cars
	Limit       int      `json:"limit"`       // candidates to return
}

// Seat features usable in require/prefer/avoid.
var seatFeatures = map[string]func(*seat) bool{
	"window":         func(s *seat) bool { return s.Window },
	"aisle":          func(s *seat) bool { return s.Aisle },
	"table":          func(s *seat) bool { return s.Table },
	"front":          func(s *seat) bool { return s.CarFront },
	"back":           func(s *seat) bool { return !s.CarFront },
	"neighbour-free": func(s *seat) bool { return s.NeighFree },
	"end-row":        func(s *seat) bool { return s.EndRow },
}

// Group preferences (prefer only).
var groupFeatures = map[string]bool{"empty-cabin": true}

var arrangements = map[string]string{
	"together":     "side by side, face to face or in one row (default for 2+ seats)",
	"side-by-side": "2 seats next to each other on the same side of the aisle",
	"face-to-face": "a bay of facing seats on one side of the aisle (up to 4)",
	"same-row":     "one row, may span the aisle",
	"same-cabin":   "anywhere in one cabin (compartment) of a car",
	"same-car":     "anywhere in one car",
	"any":          "anywhere on the train, best seat each",
}

var featureAliases = map[string]string{
	"windows": "window", "fereastra": "window", "geam": "window",
	"culoar": "aisle", "masa": "table", "tables": "table",
	"forward": "front", "facing-front": "front", "car-front": "front",
	"backward": "back", "facing-back": "back", "car-back": "back",
	"quiet": "neighbour-free", "alone": "neighbour-free", "empty-neighbour": "neighbour-free",
	"door": "end-row", "doors": "end-row", "near-door": "end-row",
	"empty": "empty-cabin", "quiet-cabin": "empty-cabin",
}

func normFeature(f string) string {
	f = strings.ToLower(strings.TrimSpace(f))
	if a, ok := featureAliases[f]; ok {
		return a
	}
	return f
}

func (r *rules) normalize(defaultClass int) error {
	if r.Count <= 0 {
		r.Count = 1
	}
	if r.Count > maxTickets {
		return fail(exitUsage, "at most %d seats per order", maxTickets)
	}
	if r.Class == 0 {
		r.Class = defaultClass
	}
	if r.Arrangement == "" {
		r.Arrangement = "together"
		if r.Count == 1 {
			r.Arrangement = "any"
		}
	}
	if _, ok := arrangements[r.Arrangement]; !ok {
		return fail(exitUsage, "unknown arrangement %q (%s)", r.Arrangement, keys(arrangements))
	}
	if r.Limit <= 0 {
		r.Limit = 5
	}
	norm := func(list []string, allowGroup bool) ([]string, error) {
		var out []string
		for _, f := range list {
			f = normFeature(f)
			if f == "" {
				continue
			}
			_, seatOK := seatFeatures[f]
			isCar := strings.HasPrefix(f, "car:")
			if !seatOK && !(allowGroup && (groupFeatures[f] || isCar)) {
				return nil, fail(exitUsage, "unknown seat feature %q (seat: %s; prefer also: empty-cabin, car:N)", f, keys(seatFeatures))
			}
			out = append(out, f)
		}
		return out, nil
	}
	var err error
	if r.Require, err = norm(r.Require, false); err != nil {
		return err
	}
	if r.Prefer, err = norm(r.Prefer, true); err != nil {
		return err
	}
	r.Avoid, err = norm(r.Avoid, false)
	return err
}

type candidate struct {
	Rank        int      `json:"rank"`
	Score       int      `json:"score"` // 0-100
	Seats       []string `json:"seats"` // car/number refs, pass these to `cart seats`
	SeatIDs     []int    `json:"seat_ids"`
	Car         string   `json:"car"`
	Arrangement string   `json:"arrangement"`
	Details     []string `json:"details"`         // one line per seat
	Unmet       []string `json:"unmet,omitempty"` // preferences not (fully) satisfied

	raw   float64
	seats []*seat
}

// pick returns the best seat groups on a train for the rules.
func pick(cars []car, r rules) ([]candidate, int) {
	eligible := 0
	var cands []candidate
	seen := map[string]bool{}
	add := func(g []*seat) {
		if len(g) != r.Count {
			return
		}
		arr := arrangementOf(g)
		if !arrangementOK(r.Arrangement, arr, g) {
			return
		}
		ids := make([]int, len(g))
		for i, s := range g {
			ids[i] = s.ID
		}
		sort.Ints(ids)
		key := fmt.Sprint(ids)
		if seen[key] {
			return
		}
		seen[key] = true
		cands = append(cands, scoreGroup(g, arr, r))
	}

	for _, c := range cars {
		if !carAllowed(c.Number, r) {
			continue
		}
		var pool []*seat
		for _, s := range c.Seats {
			if s.Free && s.Class == r.Class && meetsAll(s, r.Require) {
				pool = append(pool, s)
			}
		}
		eligible += len(pool)
		if len(pool) < r.Count {
			continue
		}
		switch r.Arrangement {
		case "any", "same-car":
			add(bestN(pool, r.Count, r))
		case "same-cabin":
			for _, cab := range groupBy(pool, func(s *seat) string { return s.Cabin }) {
				add(bestN(cab, r.Count, r))
			}
		default:
			for _, win := range rowWindows(pool, r.Count) {
				for _, g := range subsets(win, r.Count, r) {
					add(g)
				}
			}
		}
	}
	if r.Arrangement == "any" && len(cars) > 1 {
		// Best seats across cars too.
		var all []*seat
		for _, c := range cars {
			if carAllowed(c.Number, r) {
				for _, s := range c.Seats {
					if s.Free && s.Class == r.Class && meetsAll(s, r.Require) {
						all = append(all, s)
					}
				}
			}
		}
		if len(all) >= r.Count {
			add(bestN(all, r.Count, r))
		}
	}

	sort.SliceStable(cands, func(i, j int) bool {
		if cands[i].raw != cands[j].raw {
			return cands[i].raw > cands[j].raw
		}
		return cands[i].SeatIDs[0] < cands[j].SeatIDs[0]
	})
	cands = diversify(cands, r.Limit)
	for i := range cands {
		cands[i].Rank = i + 1
	}
	return cands, eligible
}

// diversify keeps the top candidates but avoids returning five near-copies
// of the same spot: at most two per car/cabin area until the list is short.
func diversify(c []candidate, limit int) []candidate {
	var out, rest []candidate
	perArea := map[string]int{}
	for _, x := range c {
		area := x.Car + "/" + x.seats[0].Cabin
		if perArea[area] < 2 {
			perArea[area]++
			out = append(out, x)
		} else {
			rest = append(rest, x)
		}
		if len(out) == limit {
			return out
		}
	}
	for _, x := range rest {
		if len(out) == limit {
			break
		}
		out = append(out, x)
	}
	return out
}

func carAllowed(n string, r rules) bool {
	for _, a := range r.AvoidCars {
		if a == n {
			return false
		}
	}
	if len(r.Cars) == 0 {
		return true
	}
	for _, a := range r.Cars {
		if a == n {
			return true
		}
	}
	return false
}

func meetsAll(s *seat, feats []string) bool {
	for _, f := range feats {
		if !seatFeatures[f](s) {
			return false
		}
	}
	return true
}

// rowWindows groups seats of one car into small neighbourhoods: runs of up
// to three consecutive rows of a cabin, per side and across the aisle.
func rowWindows(pool []*seat, n int) [][]*seat {
	var out [][]*seat
	for _, cab := range groupBy(pool, func(s *seat) string { return s.Cabin }) {
		var rows []int
		byRow := map[int][]*seat{}
		for _, s := range cab {
			if _, ok := byRow[s.Row]; !ok {
				rows = append(rows, s.Row)
			}
			byRow[s.Row] = append(byRow[s.Row], s)
		}
		sort.Ints(rows)
		maxSpan := 2
		if n > 4 {
			maxSpan = 3
		}
		for i := range rows {
			for span := 1; span <= maxSpan && i+span <= len(rows); span++ {
				if rows[i+span-1]-rows[i] != span-1 {
					break // rows must be consecutive
				}
				for side := -1; side <= 1; side++ { // -1 both, 0 left, 1 right
					var w []*seat
					for _, r := range rows[i : i+span] {
						for _, s := range byRow[r] {
							if side < 0 || s.side() == side {
								w = append(w, s)
							}
						}
					}
					if len(w) >= n {
						out = append(out, w)
					}
				}
			}
		}
	}
	return out
}

// subsets enumerates n-seat groups from a window (capped for big windows).
func subsets(w []*seat, n int, r rules) [][]*seat {
	if len(w) > 10 {
		w = append([]*seat(nil), w...)
		sort.SliceStable(w, func(i, j int) bool { return seatScore(w[i], r) > seatScore(w[j], r) })
		w = w[:10]
	}
	var out [][]*seat
	idx := make([]int, n)
	var rec func(start, k int)
	rec = func(start, k int) {
		if k == n {
			g := make([]*seat, n)
			for i, j := range idx {
				g[i] = w[j]
			}
			out = append(out, g)
			return
		}
		for i := start; i <= len(w)-(n-k); i++ {
			idx[k] = i
			rec(i+1, k+1)
		}
	}
	rec(0, 0)
	return out
}

func bestN(pool []*seat, n int, r rules) []*seat {
	p := append([]*seat(nil), pool...)
	sort.SliceStable(p, func(i, j int) bool { return seatScore(p[i], r) > seatScore(p[j], r) })
	if len(p) < n {
		return nil
	}
	return p[:n]
}

func groupBy(seats []*seat, key func(*seat) string) [][]*seat {
	var order []string
	m := map[string][]*seat{}
	for _, s := range seats {
		k := key(s)
		if _, ok := m[k]; !ok {
			order = append(order, k)
		}
		m[k] = append(m[k], s)
	}
	out := make([][]*seat, 0, len(order))
	for _, k := range order {
		out = append(out, m[k])
	}
	return out
}

// arrangementOf names the shape of a group.
func arrangementOf(g []*seat) string {
	if len(g) == 1 {
		return "single"
	}
	rows, sides, cabins := map[int]bool{}, map[int]bool{}, map[string]bool{}
	for _, s := range g {
		rows[s.Row], sides[s.side()], cabins[s.Cabin] = true, true, true
	}
	switch {
	case len(cabins) > 1:
		return "same-car"
	case len(rows) == 1 && len(sides) == 1 && len(g) == 2 && abs(g[0].Col-g[1].Col) == 1:
		return "side-by-side"
	case len(rows) == 1:
		return "same-row"
	case len(rows) == 2 && len(sides) == 1 && facingBay(g):
		return "face-to-face"
	}
	return "same-cabin"
}

// facingBay: two consecutive rows where the first faces the car's back and
// the second its front, i.e. the passengers look at each other.
func facingBay(g []*seat) bool {
	lo := g[0].Row
	for _, s := range g {
		lo = min(lo, s.Row)
	}
	for _, s := range g {
		if s.Row != lo && s.Row != lo+1 {
			return false
		}
		if s.Row == lo && s.CarFront || s.Row == lo+1 && !s.CarFront {
			return false
		}
	}
	return true
}

func arrangementOK(want, got string, g []*seat) bool {
	switch want {
	case "any", "same-car":
		return true
	case "same-cabin":
		return got != "same-car"
	case "together":
		switch got {
		case "side-by-side", "face-to-face", "single":
			return true
		case "same-row":
			return len(g) >= 3 || acrossAisleAdjacent(g)
		case "same-cabin":
			return len(g) >= 5
		}
		return false
	default:
		return want == got
	}
}

// acrossAisleAdjacent: 2 seats in one row on either side of the aisle.
func acrossAisleAdjacent(g []*seat) bool {
	return len(g) == 2 && g[0].Aisle && g[1].Aisle && g[0].side() != g[1].side()
}

func arrangementBonus(arr string, g []*seat) float64 {
	switch arr {
	case "side-by-side":
		return 8
	case "face-to-face":
		if len(g) == 2 && g[0].Col != g[1].Col {
			return 4 // diagonal across the table
		}
		return 7
	case "same-row":
		return 5
	case "single":
		return 0
	case "same-cabin":
		return 2
	}
	return 0
}

// seatScore ranks single seats by the preferences (used to prune pools).
func seatScore(s *seat, r rules) float64 {
	score := 0.0
	w := 64.0
	for _, f := range r.Prefer {
		if fn, ok := seatFeatures[f]; ok && fn(s) {
			score += w
		}
		if strings.HasPrefix(f, "car:") && s.Car == strings.TrimPrefix(f, "car:") {
			score += w
		}
		w /= 2
	}
	for _, f := range r.Avoid {
		if seatFeatures[f](s) {
			score -= 16
		}
	}
	if s.NeighFree {
		score += 0.5
	}
	return score
}

// scoreGroup scores a group: ranked preferences first (each worth half the
// previous one), then avoided features, arrangement and emptiness.
func scoreGroup(g []*seat, arr string, r rules) candidate {
	n := float64(len(g))
	c := candidate{Car: g[0].Car, Arrangement: arr, seats: g}
	sort.Slice(g, func(i, j int) bool { return g[i].ID < g[j].ID })
	for _, s := range g {
		c.Seats = append(c.Seats, s.Ref)
		c.SeatIDs = append(c.SeatIDs, s.ID)
		c.Details = append(c.Details, describeSeat(s))
	}
	raw, maxRaw, w := 0.0, 0.0, 64.0
	for _, f := range r.Prefer {
		var got float64
		switch {
		case f == "empty-cabin":
			got = cabinEmptiness(g[0])
		case strings.HasPrefix(f, "car:"):
			if g[0].Car == strings.TrimPrefix(f, "car:") {
				got = 1
			}
		default:
			k := 0
			for _, s := range g {
				if seatFeatures[f](s) {
					k++
				}
			}
			got = float64(k) / n
		}
		raw += w * got
		maxRaw += w
		if got < 1 {
			c.Unmet = append(c.Unmet, fmt.Sprintf("%s (%s)", f, fraction(got, len(g), f)))
		}
		w /= 2
	}
	for _, f := range r.Avoid {
		k := 0
		for _, s := range g {
			if seatFeatures[f](s) {
				k++
			}
		}
		if k > 0 {
			raw -= 16 * float64(k) / n
			c.Unmet = append(c.Unmet, fmt.Sprintf("avoid %s (%d/%d seats)", f, k, len(g)))
		}
	}
	raw += arrangementBonus(arr, g) + 3*cabinEmptiness(g[0])
	maxRaw += 8 + 3
	c.raw = raw
	c.Score = max(0, int(100*raw/maxRaw+0.5))
	return c
}

func fraction(got float64, n int, f string) string {
	if f == "empty-cabin" {
		return fmt.Sprintf("cabin %.0f%% free", got*100)
	}
	if strings.HasPrefix(f, "car:") {
		return "other car"
	}
	return fmt.Sprintf("%.0f/%d seats", got*float64(n), n)
}

// cabinEmptiness is the share of free seats in the seat's cabin; set by pick.
var cabinFree = map[string]float64{}

func cabinEmptiness(s *seat) float64 { return cabinFree[s.Car+"/"+s.Cabin] }

func computeCabinFree(cars []car) {
	for _, c := range cars {
		tot, free := map[string]int{}, map[string]int{}
		for _, s := range c.Seats {
			tot[s.Cabin]++
			if s.Free {
				free[s.Cabin]++
			}
		}
		for k, t := range tot {
			cabinFree[c.Number+"/"+k] = float64(free[k]) / float64(t)
		}
	}
}

func describeSeat(s *seat) string {
	var f []string
	if s.Window {
		f = append(f, "window")
	} else if s.Aisle {
		f = append(f, "aisle")
	} else {
		f = append(f, "middle")
	}
	if s.Table {
		f = append(f, "table")
	}
	if s.CarFront {
		f = append(f, "faces car front")
	} else {
		f = append(f, "faces car back")
	}
	if s.EndRow {
		f = append(f, "end row (doors)")
	}
	if !s.NeighFree {
		f = append(f, "neighbour taken")
	}
	return fmt.Sprintf("%s: class %d, cabin %s row %d — %s", s.Ref, s.Class, s.Cabin, s.Row, strings.Join(f, ", "))
}

func abs(x int) int {
	if x < 0 {
		return -x
	}
	return x
}

func keys[V any](m map[string]V) string {
	k := make([]string, 0, len(m))
	for x := range m {
		k = append(k, x)
	}
	sort.Strings(k)
	return strings.Join(k, ", ")
}
