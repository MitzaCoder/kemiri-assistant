package main

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
)

var bucharest = mustLoadLocation("Europe/Bucharest")

func mustLoadLocation(name string) *time.Location {
	loc, err := time.LoadLocation(name)
	if err != nil {
		panic(err)
	}
	return loc
}

// classInfo is a travel class offered on one train.
type classInfo struct {
	Class               int      `json:"class"`
	Default             bool     `json:"default"`
	ReservationRequired bool     `json:"reservation_required"` // seat reserved (and chosen) at purchase
	Available           bool     `json:"available"`
	FullFare            *float64 `json:"full_fare_lei,omitempty"` // adult ("intreg") fare, excl. seat reservation
}

// leg is one train ride within an itinerary.
type leg struct {
	Train      string      `json:"train"`    // public number, e.g. "16595"
	TrainID    int         `json:"train_id"` // internal id used by seats/cart
	Tier       string      `json:"tier"`     // Regio, Regio Express, InterRegio
	Route      string      `json:"route"`
	From       string      `json:"from"`
	FromID     int         `json:"from_id"`
	To         string      `json:"to"`
	ToID       int         `json:"to_id"`
	Departs    string      `json:"departs"` // local time, "2026-10-01 17:30"
	Arrives    string      `json:"arrives"`
	DistanceKM float64     `json:"distance_km"`
	Classes    []classInfo `json:"classes"`
	SeatMap    bool        `json:"seat_map"` // seats can be chosen (reservation-required class)

	// Kept in the cart file so a leg survives a reload.
	TierID   int    `json:"tier_id"`
	RouteID  int    `json:"route_id"`
	TripDate string `json:"trip_date"` // API format, 2026-10-01T00:00:00
}

// depTime is the departure as a time; Departs is the stored form.
func (l leg) depTime() time.Time { return parseLocal(l.Departs) }

type itinerary struct {
	Option   int     `json:"option"`
	Departs  string  `json:"departs"`
	Arrives  string  `json:"arrives"`
	Duration string  `json:"duration"`
	Changes  int     `json:"changes"`
	Trains   string  `json:"trains"` // "16595" or "10506+10572"
	Legs     []leg   `json:"legs"`
	FullFare float64 `json:"full_fare_lei,omitempty"` // default classes, one adult, excl. reservations
}

type searchOpts struct {
	after, before string // HH:MM on departure
	train         string // keep itineraries using this train number
	direct        bool
	fares         bool
}

// search returns the itineraries between two stations on a date (YYYY-MM-DD).
func search(fromQ, toQ, date string, o searchOpts) (from, to station, out []itinerary, err error) {
	if from, err = resolveStation(fromQ); err != nil {
		return
	}
	if to, err = resolveStation(toQ); err != nil {
		return
	}
	sols, err := fetchSolutions(from.Name, to.Name, date)
	if err != nil {
		return
	}
	var ids []string
	seen := map[string]bool{}
	var tripDate string
	for _, s := range sols {
		for _, t := range s.Trips {
			if !seen[t.TrainID] {
				seen[t.TrainID] = true
				ids = append(ids, t.TrainID)
			}
			tripDate = t.TripDate
		}
	}
	classes := map[string]apiTrainClasses{}
	if len(ids) > 0 {
		if classes, err = fetchTrainClasses(ids, tripDate); err != nil {
			return
		}
	}
	fares := fareCache{}
	for _, s := range sols {
		it := itinerary{Changes: len(s.Trips) - 1}
		var trains []string
		for _, t := range s.Trips {
			l := makeLeg(t, classes[t.TrainID])
			if o.fares {
				for i := range l.Classes {
					if f, ok := fares.get(l, l.Classes[i].Class, 1); ok {
						l.Classes[i].FullFare = &f
					}
				}
			}
			it.Legs = append(it.Legs, l)
			trains = append(trains, l.Train)
		}
		if len(it.Legs) == 0 {
			continue
		}
		first, last := it.Legs[0], it.Legs[len(it.Legs)-1]
		it.Departs, it.Arrives, it.Trains = first.Departs, last.Arrives, strings.Join(trains, "+")
		if dep, arr := parseLocal(first.Departs), parseLocal(last.Arrives); !dep.IsZero() && !arr.IsZero() {
			it.Duration = fmtDuration(arr.Sub(dep))
		}
		for _, l := range it.Legs {
			for _, c := range l.Classes {
				if c.Default && c.FullFare != nil {
					it.FullFare += *c.FullFare
				}
			}
		}
		if keepItinerary(it, o) {
			out = append(out, it)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Departs < out[j].Departs })
	for i := range out {
		out[i].Option = i + 1
	}
	return
}

func keepItinerary(it itinerary, o searchOpts) bool {
	hm := it.Departs[len(it.Departs)-5:]
	if o.after != "" && hm < o.after || o.before != "" && hm > o.before {
		return false
	}
	if o.direct && it.Changes > 0 {
		return false
	}
	if o.train != "" {
		for _, l := range it.Legs {
			if l.Train == o.train {
				return true
			}
		}
		return false
	}
	return true
}

func makeLeg(t apiTrip, tc apiTrainClasses) leg {
	l := leg{
		Train:      t.Train,
		TrainID:    atoi(t.TrainID),
		Tier:       t.Tier.Name,
		TierID:     atoi(strings.TrimPrefix(t.Tier.ID, "tier-")),
		Route:      t.Route.Name,
		RouteID:    atoi(strings.TrimPrefix(t.Route.ID, "route-")),
		From:       t.Departure.StationName,
		FromID:     atoi(strings.TrimPrefix(t.Departure.ID, "station-")),
		To:         t.Arrival.StationName,
		ToID:       atoi(strings.TrimPrefix(t.Arrival.ID, "station-")),
		DistanceKM: t.Distance,
		TripDate:   t.TripDate,
	}
	l.Departs = fmtLocal(stopTime(t.TripDate, t.Departure.Departure))
	l.Arrives = fmtLocal(stopTime(t.TripDate, t.Arrival.Arrival))
	for _, c := range tc.ClassNames {
		if c.ClassNameID == nil {
			continue // bicycle places
		}
		ci := classInfo{Class: *c.ClassNameID, Default: c.IsDefault,
			ReservationRequired: c.IsReservationMandatory, Available: c.IsCurrentlyAvailable}
		l.Classes = append(l.Classes, ci)
		if ci.ReservationRequired {
			l.SeatMap = true
		}
	}
	return l
}

// stopTime combines the trip date with a stop's HH:MM:SS and day offset.
func stopTime(tripDate string, t apiTime) time.Time {
	d, err := time.ParseInLocation("2006-01-02", tripDate[:min(10, len(tripDate))], bucharest)
	if err != nil {
		return time.Time{}
	}
	hms := strings.Split(t.Time, ":")
	if len(hms) < 2 {
		return time.Time{}
	}
	return time.Date(d.Year(), d.Month(), d.Day()+t.Day, atoi(hms[0]), atoi(hms[1]), 0, 0, bucharest)
}

func fmtLocal(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.In(bucharest).Format("2006-01-02 15:04")
}

func parseLocal(s string) time.Time {
	t, _ := time.ParseInLocation("2006-01-02 15:04", s, bucharest)
	return t
}

func fmtDuration(d time.Duration) string {
	m := int(d.Minutes())
	return fmt.Sprintf("%dh%02d", m/60, m%60)
}

func atoi(s string) int {
	n, _ := strconv.Atoi(strings.TrimSpace(s))
	return n
}

// fareCache memoises prices: they depend on class, distance band, tier and
// discount, so one search needs only a handful of lookups.
type fareCache map[string]*apiPrice

func (c fareCache) lookup(l leg, class, discountID int) (apiPrice, error) {
	key := fmt.Sprint(class, l.DistanceKM, l.TierID, l.TripDate, discountID)
	if p, ok := c[key]; ok && p != nil {
		return *p, nil
	}
	p, err := fetchPrice(class, l.DistanceKM, l.TierID, l.TripDate, discountID)
	if err != nil {
		return apiPrice{}, err
	}
	c[key] = &p
	return p, nil
}

func (c fareCache) get(l leg, class, discountID int) (float64, bool) {
	p, err := c.lookup(l, class, discountID)
	return p.Income, err == nil
}
