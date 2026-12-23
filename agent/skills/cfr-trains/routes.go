package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
)

// mapViewModel is the base64 JSON each itinerary embeds for its map: the
// full stop structure, without station names.
type mapViewModel struct {
	TrainsOnMap []struct {
		RunningNumber   string `json:"RunningNumber"`
		Rank            string `json:"Rank"`
		OperatorID      *int   `json:"OperatorId"`
		StationInTrains []struct {
			StationID             *int    `json:"StationId"`
			ArrivalDateTime       string  `json:"ArrivalDateTime"`
			DepartureDateTime     string  `json:"DepartureDateTime"`
			ArrivalDelay          *int    `json:"ArrivalDelay"`
			DepartureDelay        *int    `json:"DepartureDelay"`
			ArrivalDelayIsReal    bool    `json:"ArrivalDelayIsReal"`
			DepartureDelayIsReal  bool    `json:"DepartureDelayIsReal"`
			IsCanceledAtArrival   bool    `json:"IsCanceledAtArrival"`
			IsCanceledAtDeparture bool    `json:"IsCanceledAtDeparture"`
			TrainServiceIDs       []int   `json:"TrainServiceIds"`
			Platform              *string `json:"Platform"`
			Km                    *int    `json:"Km"`
			TrainDescription      *string `json:"TrainDescription"`
		} `json:"StationInTrains"`
	} `json:"TrainsOnMap"`
}

type timePlace struct {
	Time    string `json:"time"`
	Station string `json:"station"`
}

type routeTrain struct {
	Rank              string `json:"rank"`
	Number            string `json:"number"`
	OperatorID        *int   `json:"operatorId"`
	ServiceIDs        []int  `json:"serviceIds,omitempty"`
	BranchCode        string `json:"branchCode,omitempty"`
	DepartureDateTime string `json:"departureDateTime,omitempty"`
	Operator          string `json:"operator,omitempty"`
}

type routeStop struct {
	StationID            *int   `json:"stationId"`
	Arrival              string `json:"arrival"`
	Departure            string `json:"departure"`
	Km                   *int   `json:"km"`
	TrainNumber          string `json:"trainNumber"`
	TrainRank            string `json:"trainRank"`
	ArrivalDelayMin      *int   `json:"arrivalDelayMin"`
	ArrivalDelayIsReal   bool   `json:"arrivalDelayIsReal"`
	DepartureDelayMin    *int   `json:"departureDelayMin"`
	DepartureDelayIsReal bool   `json:"departureDelayIsReal"`
	CanceledAtArrival    bool   `json:"canceledAtArrival,omitempty"`
	CanceledAtDeparture  bool   `json:"canceledAtDeparture,omitempty"`
	Platform             string `json:"platform,omitempty"`
	TrainName            string `json:"trainName,omitempty"`
	Station              string `json:"station,omitempty"`
}

type fareQuote struct {
	FareType string      `json:"fareType,omitempty"`
	PerTrain []fareTrain `json:"perTrain,omitempty"`
	TotalRon *float64    `json:"totalRon,omitempty"`
	Error    string      `json:"error,omitempty"`
}

type fareTrain struct {
	Ron float64 `json:"ron"`
}

type itinerary struct {
	Index     int          `json:"index"`
	Departure timePlace    `json:"departure"`
	Arrival   timePlace    `json:"arrival"`
	Duration  string       `json:"duration"`
	Direct    bool         `json:"direct"`
	Trains    []routeTrain `json:"trains"`
	Stops     []routeStop  `json:"stops,omitzero"` // nil with --summary
	Fares     *fareQuote   `json:"fares,omitempty"`

	transactionString string // needed for fare quotes; 1.5 KB of noise otherwise
}

type routesQuery struct {
	From              string `json:"from"`
	To                string `json:"to"`
	Date              string `json:"date"`
	ConnectionsTypeID string `json:"connectionsTypeId"`
	OrderingTypeID    string `json:"orderingTypeId"`
	TimeSelectionID   string `json:"timeSelectionId"`
	MinutesInDay      string `json:"minutesInDay"`
	AfterDep          string `json:"afterDep,omitempty"`
	BeforeDep         string `json:"beforeDep,omitempty"`
	AfterArr          string `json:"afterArr,omitempty"`
	BeforeArr         string `json:"beforeArr,omitempty"`
	Summary           bool   `json:"summary,omitempty"`
}

type routesResult struct {
	Query       routesQuery `json:"query"`
	Count       int         `json:"count"`
	Itineraries []itinerary `json:"itineraries"`
}

// hhmmOf extracts "HH:MM" from an ISO "2026-09-25T06:49:00".
func hhmmOf(iso string) string {
	if len(iso) < 8 {
		return ""
	}
	return iso[len(iso)-8 : len(iso)-3]
}

// parseItinerary parses one <li id="li-itinerary-N"> block.
func parseItinerary(row string, idx int) itinerary {
	it := itinerary{Index: idx, Trains: []routeTrain{}, Stops: []routeStop{}}

	var vm mapViewModel
	if b64 := hiddenField(row, "mapViewModel"); b64 != "" {
		if raw, err := base64.StdEncoding.DecodeString(b64); err == nil {
			_ = json.Unmarshal(raw, &vm) // a broken model just leaves trains/stops empty
		}
	}

	// Live-status forms, one per train: DepartureDateTime / BranchCode.
	type liveForm struct{ departureDateTime, branchCode string }
	var forms []liveForm
	for _, f := range allBetween(row, `<form id="form-last-report-`, "</form>") {
		forms = append(forms, liveForm{hiddenField(f, "DepartureDateTime"), hiddenField(f, "BranchCode")})
	}

	for ti, t := range vm.TrainsOnMap {
		tr := routeTrain{Rank: t.Rank, Number: t.RunningNumber, OperatorID: t.OperatorID}
		if len(t.StationInTrains) > 0 {
			tr.ServiceIDs = t.StationInTrains[0].TrainServiceIDs
		}
		if ti < len(forms) {
			tr.BranchCode, tr.DepartureDateTime = forms[ti].branchCode, forms[ti].departureDateTime
		}
		it.Trains = append(it.Trains, tr)
		for _, st := range t.StationInTrains {
			stop := routeStop{
				StationID:            st.StationID,
				Arrival:              st.ArrivalDateTime,
				Departure:            st.DepartureDateTime,
				Km:                   st.Km,
				TrainNumber:          t.RunningNumber,
				TrainRank:            t.Rank,
				ArrivalDelayMin:      st.ArrivalDelay,
				ArrivalDelayIsReal:   st.ArrivalDelayIsReal,
				DepartureDelayMin:    st.DepartureDelay,
				DepartureDelayIsReal: st.DepartureDelayIsReal,
				CanceledAtArrival:    st.IsCanceledAtArrival,
				CanceledAtDeparture:  st.IsCanceledAtDeparture,
			}
			if st.Platform != nil {
				stop.Platform = *st.Platform
			}
			if st.TrainDescription != nil {
				stop.TrainName = *st.TrainDescription
			}
			it.Stops = append(it.Stops, stop)
		}
	}

	// Headline stations.
	for _, sp := range captures(row, `text-0-8rem\s*">([^<]+)</span>`) {
		t := clean(sp[0])
		if len(t) <= 2 || t == "Plecare la" || t == "Sosire la" {
			continue
		}
		if it.Departure.Station == "" {
			it.Departure.Station = t
		} else if it.Arrival.Station == "" && t != it.Departure.Station {
			it.Arrival.Station = t
		}
	}

	// Station names come from the details section, one part per train, in
	// document order (the stations-div ids are global counters). Each train's
	// stops are [origin] + intermediates + [terminus]: the part lists the
	// intermediates, the origins come from the part headers, and a train's
	// terminus is the next train's origin (or the itinerary's arrival).
	stationDivs := matchStarts(row, `id="div-itinerary-part-\d+-stations"`)
	var origins []string
	for _, c := range captures(row, `<div class="col-9 text-1-1rem">\s*([^<]+?)\s*</div>`) {
		origins = append(origins, clean(c[0]))
	}
	first := 0 // index of train k's first stop in it.Stops
	for k, t := range vm.TrainsOnMap {
		stops := it.Stops[first : first+len(t.StationInTrains)]
		first += len(t.StationInTrains)
		if len(stops) == 0 {
			continue
		}
		var names []string
		if k < len(origins) {
			names = append(names, origins[k])
		}
		if k < len(stationDivs) {
			seg := sliceFrom(row, stationDivs[k], "<!--Arriving details-->", "<!--Train right column details-->")
			for _, div := range allBetween(seg, `<div class="pl-2 mt-1 mt-sm-0 mb-1 mb-sm-0 pl-sm-3">`, "</div>") {
				if name := clean(div); name != "" {
					names = append(names, name)
				}
			}
		}
		for j, nm := range names[:min(len(names), len(stops))] {
			stops[j].Station = nm
		}
		terminus := it.Arrival.Station
		if k+1 < len(origins) {
			terminus = origins[k+1]
		}
		if terminus != "" {
			stops[len(stops)-1].Station = terminus
		}
	}

	// Per-train operators ("Operat de X" in the details section).
	if ops := captures(row, `Operat de\s+([^<\r\n]+)`); len(ops) == len(it.Trains) {
		for i := range it.Trains {
			it.Trains[i].Operator = squash(ops[i][0])
		}
	}

	// Headline times.
	if trains := vm.TrainsOnMap; len(trains) > 0 {
		if s := trains[0].StationInTrains; len(s) > 0 {
			it.Departure.Time = hhmmOf(s[0].DepartureDateTime)
		}
		if s := trains[len(trains)-1].StationInTrains; len(s) > 0 {
			it.Arrival.Time = hhmmOf(s[len(s)-1].ArrivalDateTime)
		}
	}

	it.Duration = clean(firstCap(row,
		`<!--Duration-->\s*<div>\s*<span class="d-inline-block">\s*([^<]+?)\s*</span>`))
	it.Direct = strings.Contains(row, "Tren direct")
	it.transactionString = attrValueAfter(row, "TransactionString", "value", 6000)
	return it
}

// quoteFare asks the site for the price of an itinerary.
func quoteFare(transactionString, fareType string, serviceIDs []int) (*fareQuote, error) {
	fields := []field{
		{"TicketFareType", fareType},
		{"TransactionString", transactionString},
	}
	fields = append(fields, recaptcha...)
	for i, sid := range serviceIDs {
		fields = append(fields, field{fmt.Sprintf("trainServiceId[%d]", i), strconv.Itoa(sid)})
	}
	body, err := postSearch(apiURL("Itineraries/Price"), fields)
	if err != nil {
		return nil, err
	}
	prices := captures(body, `<strong>\s*([\d.,]+)\s*Lei</strong>`)
	if len(prices) == 0 {
		return &fareQuote{Error: truncRunes(clean(body), 200)}, nil
	}
	q := &fareQuote{FareType: fareType, TotalRon: new(float64)}
	for _, p := range prices {
		v, err := strconv.ParseFloat(strings.ReplaceAll(p[0], ",", "."), 64)
		if err != nil {
			return &fareQuote{Error: "unparseable price " + p[0]}, nil
		}
		*q.TotalRon += v
		q.PerTrain = append(q.PerTrain, fareTrain{v})
	}
	return q, nil
}

// routesHolderURL is the results-holder page that hands out the ConfirmationKey.
func routesHolderURL(fromSlug, toSlug string, params []field) string {
	return siteURL("Rute-trenuri/"+fromSlug+"/"+toSlug) + "?" + encodeFields(params)
}

func boolField(b bool) string {
	if b {
		return "True"
	}
	return "False"
}

func cmdRoutes(from, to, date string, o routeOpts) error {
	fromSlug, toSlug := slugify(from), slugify(to)
	q := routesQuery{
		From: from, To: to, Date: date,
		ConnectionsTypeID: o.connections, OrderingTypeID: o.ordering,
		TimeSelectionID: o.timeSel, MinutesInDay: o.minutesInDay, Summary: o.summary,
	}
	for _, f := range []struct {
		mins int
		dst  *string
	}{{o.afterDep, &q.AfterDep}, {o.beforeDep, &q.BeforeDep}, {o.afterArr, &q.AfterArr}, {o.beforeArr, &q.BeforeArr}} {
		if f.mins >= 0 {
			*f.dst = fmtHM(f.mins)
		}
	}

	ck, err := confirmationKey(routesHolderURL(fromSlug, toSlug, []field{
		{"DepartureDate", date},
		{"TimeSelectionId", o.timeSel},
		{"MinutesInDay", o.minutesInDay},
		{"OrderingTypeId", o.ordering},
		{"ConnectionsTypeId", o.connections},
		{"BetweenTrainsMinimumMinutes", o.minTransfer},
		{"ChangeStationName", o.change},
	}))
	if err != nil {
		return err
	}
	frag, err := postSearch(siteURL("Itineraries/GetItineraries"), append([]field{
		{"DepartureStationName", fromSlug},
		{"ArrivalStationName", toSlug},
		{"DepartureTrainRunningNumber", ""},
		{"ArrivalTrainRunningNumber", ""},
		{"ChangeStationName", o.change},
		{"ConnectionsTypeId", o.connections},
		{"DepartureDate", date},
		{"MinutesInDay", o.minutesInDay},
		{"OrderingTypeId", o.ordering},
		{"TimeSelectionId", o.timeSel},
		{"BetweenTrainsMinimumMinutes", o.minTransfer},
		{"ConfirmationKey", ck},
		{"IsSearchWanted", "False"},
		{"IsOnlineBuyingRequired", boolField(o.onlineBuying)},
		{"IsBikesServiceRequired", boolField(o.bikes)},
		{"IsBarRestaurantServiceRequired", boolField(o.bar)},
		{"IsSleeperCouchetteServiceRequired", boolField(o.sleeper)},
	}, recaptcha...))
	if err != nil {
		return err
	}
	if rawDump {
		return dumpRaw(frag)
	}

	res := routesResult{Query: q, Itineraries: []itinerary{}}
	journeys := []journey{} // never null in the card, which expects a list
	rowStarts := rx(`id="li-itinerary-(\d+)">`).FindAllStringSubmatchIndex(frag, -1)
	for k, m := range rowStarts {
		end := len(frag)
		if k+1 < len(rowStarts) {
			end = rowStarts[k+1][0]
		}
		idx, _ := strconv.Atoi(frag[m[2]:m[3]])
		it := parseItinerary(frag[m[0]:end], idx)

		// The site always returns the whole day (TimeSelectionId/MinutesInDay
		// are ignored server-side), so enforce the requested windows locally.
		dep, arr := hhmmToMin(it.Departure.Time), hhmmToMin(it.Arrival.Time)
		if (o.afterDep >= 0 && dep < o.afterDep) || (o.beforeDep >= 0 && dep > o.beforeDep) ||
			(o.afterArr >= 0 && arr < o.afterArr) || (o.beforeArr >= 0 && arr > o.beforeArr) {
			continue
		}
		if o.fares && it.transactionString != "" {
			sids := make([]int, len(it.Trains))
			for i := range sids {
				sids[i] = o.serviceID
			}
			if it.Fares, err = quoteFare(it.transactionString, o.fareType, sids); err != nil {
				return err
			}
		}
		journeys = append(journeys, journeyOf(it, date))
		if o.summary {
			it.Stops = nil // per-stop details are available without --summary
		}
		res.Itineraries = append(res.Itineraries, it)
	}
	res.Count = len(res.Itineraries)
	emitWidget(journeysCard{
		Type: "train.journeys", Source: "cfr", From: from, To: to, Date: isoDate(date), Journeys: journeys,
	})
	if brief {
		briefRoutes(briefOut, q, journeys)
		return nil
	}
	return emit(res)
}
