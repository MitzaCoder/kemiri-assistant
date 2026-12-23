package main

import (
	"fmt"
	"sort"
	"strings"
)

// seat is one seat of a train for a given leg, with the features the seat
// rules work on. Car layouts are 2+2 (2+1 in first class): columns 1-2 are
// the left side, 3-4 the right side, the aisle runs between 2 and 3.
type seat struct {
	ID        int    `json:"id"`  // what the reservation API takes
	Ref       string `json:"ref"` // "car/number", e.g. "6/67" — what people read
	Car       string `json:"car"` // car number as painted on the train
	Number    string `json:"number"`
	Class     int    `json:"class"`
	Cabin     string `json:"cabin"`
	Row       int    `json:"row"`
	Col       int    `json:"col"`
	Window    bool   `json:"window"`
	Aisle     bool   `json:"aisle"`
	Table     bool   `json:"table"`
	CarFront  bool   `json:"faces_car_front"` // relative to the car, NOT the direction of travel
	Free      bool   `json:"free"`
	EndRow    bool   `json:"end_row"`        // first/last row of the car, next to the doors
	NeighFree bool   `json:"neighbour_free"` // seat beside it (same side) is free or absent
}

func (s seat) side() int {
	if s.Col <= 2 {
		return 0
	}
	return 1
}

type car struct {
	Number string
	Seats  []*seat
}

// loadSeats fetches and enriches the seat map of a leg.
func loadSeats(l leg) ([]car, error) {
	raw, err := fetchSeatMap(l.TrainID, l.FromID, l.ToID, l.TripDate)
	if err != nil {
		return nil, err
	}
	return buildCars(raw), nil
}

func buildCars(raw []apiCar) []car {
	var cars []car
	for _, rc := range raw {
		c := car{Number: rc.Number}
		for _, cab := range rc.Cabins {
			for _, s := range cab.Seats {
				c.Seats = append(c.Seats, &seat{
					ID: s.ID, Ref: rc.Number + "/" + s.Number, Car: rc.Number, Number: s.Number,
					Class: s.ClassName.ClassNameID, Cabin: cab.Number, Row: s.Row, Col: s.Column,
					Window: s.SeatProperty.IsWindowed, Table: s.SeatProperty.HasTable,
					CarFront: s.SeatProperty.IsFacedTowardFrontOfCar, Free: !s.IsReserved,
				})
			}
		}
		if len(c.Seats) == 0 {
			continue // Regio trains: a single placeholder car, free seating
		}
		sort.Slice(c.Seats, func(i, j int) bool {
			a, b := c.Seats[i], c.Seats[j]
			if a.Row != b.Row {
				return a.Row < b.Row
			}
			return a.Col < b.Col
		})
		enrich(c.Seats)
		cars = append(cars, c)
	}
	return cars
}

// enrich derives aisle, end-row and neighbour features from the layout.
func enrich(seats []*seat) {
	minRow, maxRow := seats[0].Row, seats[0].Row
	at := map[[2]int]*seat{}
	for _, s := range seats {
		at[[2]int{s.Row, s.Col}] = s
		minRow, maxRow = min(minRow, s.Row), max(maxRow, s.Row)
	}
	for _, s := range seats {
		s.EndRow = s.Row == minRow || s.Row == maxRow
		inner, outer := 2, 1 // columns of this seat's side, aisle first
		if s.side() == 1 {
			inner, outer = 3, 4
		}
		other := inner
		if s.Col == inner {
			other = outer
		}
		// Aisle seat: the inner column, or a lone seat on its side (2+1 layout).
		_, hasOther := at[[2]int{s.Row, other}]
		s.Aisle = s.Col == inner || !hasOther
		n, ok := at[[2]int{s.Row, other}]
		s.NeighFree = !ok || n.Free
	}
}

// ---- Output -----------------------------------------------------------

type carSummary struct {
	Car     string `json:"car"`
	Classes []int  `json:"classes"`
	Free    int    `json:"free"`
	Total   int    `json:"total"`
	Map     string `json:"map,omitempty"`
}

func summarize(c car, withMap bool) carSummary {
	cs := carSummary{Car: c.Number, Total: len(c.Seats)}
	seen := map[int]bool{}
	for _, s := range c.Seats {
		if s.Free {
			cs.Free++
		}
		if !seen[s.Class] {
			seen[s.Class] = true
			cs.Classes = append(cs.Classes, s.Class)
		}
	}
	sort.Ints(cs.Classes)
	if withMap {
		cs.Map = renderCar(c)
	}
	return cs
}

const mapLegend = "Seat maps: one line per row, left side | right side (aisle). Token = seat number + flags: " +
	"^ faces car front, v faces car back, W window, T table. xNN = taken. " +
	"Front/back is relative to the car; the direction of travel is not known."

// renderCar draws a car as text, one line per row.
func renderCar(c car) string {
	var b strings.Builder
	rows := map[int][]*seat{}
	var order []int
	cabinOf := map[int]string{}
	for _, s := range c.Seats {
		if _, ok := rows[s.Row]; !ok {
			order = append(order, s.Row)
			cabinOf[s.Row] = s.Cabin
		}
		rows[s.Row] = append(rows[s.Row], s)
	}
	cabin := ""
	for _, r := range order {
		if cabinOf[r] != cabin {
			cabin = cabinOf[r]
			fmt.Fprintf(&b, "cabin %s\n", cabin)
		}
		cells := [5]string{}
		for _, s := range rows[r] {
			if s.Col >= 1 && s.Col <= 4 {
				cells[s.Col] = seatToken(s)
			}
		}
		fmt.Fprintf(&b, "  r%-2d %-7s %-7s| %-7s %-7s\n", r, cells[1], cells[2], cells[3], cells[4])
	}
	return b.String()
}

func seatToken(s *seat) string {
	if !s.Free {
		return "x" + s.Number
	}
	t := s.Number
	if s.CarFront {
		t += "^"
	} else {
		t += "v"
	}
	if s.Window {
		t += "W"
	}
	if s.Table {
		t += "T"
	}
	return t
}

// findSeat resolves "car/number" or a numeric seat id.
func findSeat(cars []car, ref string) (*seat, error) {
	ref = strings.TrimSpace(ref)
	for _, c := range cars {
		for _, s := range c.Seats {
			if s.Ref == ref || fmt.Sprint(s.ID) == ref {
				return s, nil
			}
		}
	}
	return nil, fail(exitNoData, "no seat %q on this train (use car/number, e.g. 3/45)", ref)
}
