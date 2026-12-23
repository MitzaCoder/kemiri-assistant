package main

// Server-side steps of a purchase, in the order the web app performs them:
//
//   1. Orders/AddOrder        creates the order and its tickets (no charge)
//   2. reservations/make      holds the chosen seats for that order
//   3. Orders/RecalculateOrder  final amount, incl. reservation fees
//   4. payment/netopiaPayment returns a Netopia URL — money moves there
//
// Steps 1-3 are reversible: an unpaid order expires on its own and seat
// holds last ~10 minutes. Step 4 is not, and is gated in cmdCartPay.

import (
	"strings"
	"time"
)

// ---- 1. Create the order ------------------------------------------------

type orderTripReq struct {
	Departure struct {
		ID int `json:"id"`
	} `json:"departure"`
	Arrival struct {
		ID int `json:"id"`
	} `json:"arrival"`
	TrainID  int     `json:"trainId"`
	TripDate string  `json:"tripDate"`
	Distance float64 `json:"distance"`
	Price    struct {
		PriceID   int     `json:"priceId"`
		Income    float64 `json:"income"`
		Discount  float64 `json:"discount"`
		MinOffset int     `json:"minOffset"`
		MaxOffset int     `json:"maxOffset"`
	} `json:"price"`
}

type orderTicketReq struct {
	FirstName    string `json:"firstName"`
	LastName     string `json:"lastName"`
	Legitimation string `json:"legitimation"`
	Discount     struct {
		DiscountID int `json:"discountId"`
	} `json:"discount"`
	Trips        []orderTripReq `json:"trips"`
	ExtraTickets []any          `json:"extraTickets"`
}

type orderReq struct {
	OrderRequestDate string           `json:"orderRequestDate"`
	OrderReserveDate string           `json:"orderReserveDate"`
	Tickets          []orderTicketReq `json:"tickets"`
	HasReservation   bool             `json:"hasReservation"`
}

type orderResp struct {
	Order struct {
		OrderID int `json:"orderId"`
		Tickets []struct {
			TicketID  int     `json:"ticketId"`
			TrainID   any     `json:"trainId"`
			TripDate  string  `json:"tripDate"`
			ClassName string  `json:"className"`
			PriceAux  float64 `json:"priceAux"`
			Departure string  `json:"departure"`
			Arrival   string  `json:"arrival"`
			Serial    string  `json:"serial"`
		} `json:"tickets"`
	} `json:"order"`
}

// buildOrder turns the cart into the AddOrder payload.
func buildOrder(c *cart) (orderReq, error) {
	fc := fareCache{}
	now := time.Now()
	req := orderReq{
		OrderRequestDate: now.Format("2006-01-02T15:04:05.000"),
		OrderReserveDate: now.Format("2006-01-02T15:04:05.000"),
	}
	for _, p := range c.Passengers {
		t := orderTicketReq{
			FirstName: p.FirstName, LastName: p.LastName,
			Legitimation: "", ExtraTickets: []any{},
		}
		t.Discount.DiscountID = p.DiscountID
		for _, l := range c.Legs {
			price, err := fc.lookup(l.leg, l.Class, p.DiscountID)
			if err != nil {
				return req, err
			}
			var tr orderTripReq
			tr.Departure.ID, tr.Arrival.ID = l.FromID, l.ToID
			tr.TrainID, tr.TripDate, tr.Distance = l.TrainID, l.TripDate, l.DistanceKM
			tr.Price.PriceID, tr.Price.Income = price.PriceID, price.Income
			tr.Price.Discount = price.Discount
			tr.Price.MinOffset, tr.Price.MaxOffset = price.MinOffset, price.MaxOffset
			t.Trips = append(t.Trips, tr)
		}
		req.Tickets = append(req.Tickets, t)
	}
	return req, nil
}

func createOrder(c *cart) (orderResp, error) {
	req, err := buildOrder(c)
	if err != nil {
		return orderResp{}, err
	}
	var resp orderResp
	err = call("POST", "/Orders/AddOrder", nil, req, true, &resp)
	return resp, err
}

// ---- 2. Hold the seats --------------------------------------------------

type passengerInfo struct {
	FullName        string `json:"fullName"`
	TicketID        int    `json:"ticketId"`
	DiscountID      int    `json:"discountId"`
	PrefferedSeatID int    `json:"prefferedSeatId"` // API spelling
}

type reservationReq struct {
	TrainID               int             `json:"trainId"`
	TripDate              string          `json:"tripDate"`
	ClassNameID           int             `json:"classNameId"`
	DepartureID           int             `json:"departureId"`
	ArrivalID             int             `json:"arrivalId"`
	PassengersInformation []passengerInfo `json:"passengersInformation"`
	PaymentMethodID       int             `json:"paymentMethodId"`
	BillID                *int            `json:"billId"`
	UserID                int             `json:"userId"`
	DeviceID              int             `json:"deviceId"`
	OrderID               int             `json:"orderId"`
	RequestInfo           requestInfo     `json:"requestInfo"`
}

type reservationResp struct {
	ReservationResponse struct {
		Reservations []struct {
			ID            int     `json:"id"`
			Price         float64 `json:"price"`
			PassengerName string  `json:"passengerName"`
			Seat          struct {
				SeatNumber string `json:"seatNumber"`
				Car        string `json:"car"`
			} `json:"seat"`
		} `json:"reservations"`
	} `json:"reservationResponse"`
}

// buildReservations makes one request per leg, listing every passenger with
// the seat chosen for them.
func buildReservations(c *cart) []reservationReq {
	var out []reservationReq
	for _, l := range c.Legs {
		if !l.SeatMap || len(l.SeatIDs) == 0 {
			continue
		}
		r := reservationReq{
			TrainID: l.TrainID, TripDate: l.TripDate, ClassNameID: l.Class,
			DepartureID: l.FromID, ArrivalID: l.ToID,
			PaymentMethodID: cardPaymentID, UserID: onlineUserID, DeviceID: onlineDeviceID,
			OrderID: c.OrderID, RequestInfo: newRequestInfo("MakeReservation"),
		}
		for i, p := range c.Passengers {
			if i >= len(l.SeatIDs) || i >= len(c.TicketIDs) {
				break
			}
			r.PassengersInformation = append(r.PassengersInformation, passengerInfo{
				FullName:        strings.TrimSpace(p.FirstName + " " + p.LastName),
				TicketID:        c.TicketIDs[i],
				DiscountID:      p.DiscountID,
				PrefferedSeatID: l.SeatIDs[i],
			})
		}
		out = append(out, r)
	}
	return out
}

func makeReservations(c *cart) ([]reservationResp, error) {
	var out []reservationResp
	for _, req := range buildReservations(c) {
		var resp reservationResp
		if err := call("POST", "/reservations/make", nil, req, true, &resp); err != nil {
			return out, err
		}
		out = append(out, resp)
	}
	return out, nil
}

// ---- 3. Final amount ----------------------------------------------------

// recalculateOrder asks the server to re-total the order after reservations,
// as the web app does. Its response body is not relied on: the amount comes
// from fetchOrderDetail.
func recalculateOrder(orderID int) error {
	return call("GET", "/Orders/RecalculateOrder", urlValues("OrderId", orderID), nil, true, nil)
}

// heldSeat is a seat reservation attached to an order.
type heldSeat struct {
	ID    int     `json:"id"`
	Car   string  `json:"car"`
	Seat  string  `json:"seat"`
	Ref   string  `json:"ref"` // car/number
	Price float64 `json:"price_lei"`
}

// orderDetail is the server's own view of one order — the source of truth
// for the amount due, the seats held and whether it has been paid.
type orderDetail struct {
	OrderID int
	Status  string // Created, Paid, Canceled, …
	Total   float64
	Seats   []heldSeat
}

func fetchOrderDetail(orderID int) (orderDetail, error) {
	now := time.Now().In(bucharest)
	var r orderHistoryResp
	q := urlValues("startDate", now.AddDate(0, 0, -30).Format("2006-01-02"))
	q.Set("endDate", now.AddDate(1, 0, 0).Format("2006-01-02"))
	if err := call("GET", "/Orders/GetOrdersByUser", q, nil, true, &r); err != nil {
		return orderDetail{}, err
	}
	for _, o := range r.OrderHistory {
		if o.OrderID != orderID {
			continue
		}
		d := orderDetail{OrderID: o.OrderID, Status: o.Status, Total: round2(o.Total)}
		for _, t := range o.Tickets {
			for _, rv := range t.Reservations {
				d.Seats = append(d.Seats, heldSeat{
					ID: rv.ID, Car: rv.Seat.CarNumber, Seat: rv.Seat.Number,
					Ref: rv.Seat.CarNumber + "/" + rv.Seat.Number, Price: rv.Price,
				})
			}
		}
		return d, nil
	}
	return orderDetail{}, fail(exitNoData, "order %d not found in the account's orders", orderID)
}

// ---- Order history ------------------------------------------------------

type orderSummary struct {
	OrderID int     `json:"order_id"`
	Status  string  `json:"status"`
	Date    string  `json:"date"`
	Total   float64 `json:"total_lei"`
	Trips   []trip  `json:"trips"`
	// Bikes, pets and the like, and seat reservations bought on their own.
	Extras       []extraSummary       `json:"extras,omitempty"`
	Reservations []reservationSummary `json:"reservations,omitempty"`
	// Paid, with nothing in it canceled: what the site shows the codes for.
	Paid bool `json:"-"`
}

// trip is one ticket: a passenger on a train.
type trip struct {
	Train     string `json:"train"`
	From      string `json:"from"`
	To        string `json:"to"`
	Departs   string `json:"departs"`
	Class     string `json:"class"`
	Passenger string `json:"passenger"`
	Seat      string `json:"seat,omitempty"`
	Serial    string `json:"serial"`
	Canceled  bool   `json:"canceled,omitempty"`
	// The code the conductor scans; on cards only, never in the output the model reads.
	QR string `json:"-"`
}

type extraSummary struct {
	Train       string `json:"train"`
	Description string `json:"description,omitempty"`
	Departs     string `json:"departs"`
	Canceled    bool   `json:"canceled,omitempty"`
	QR          string `json:"-"`
}

type reservationSummary struct {
	Train    string `json:"train"`
	Departs  string `json:"departs"`
	Canceled bool   `json:"canceled,omitempty"`
	QR       string `json:"-"`
}

type orderHistoryResp struct {
	OrderHistory []struct {
		OrderID      int                  `json:"orderId"`
		Status       string               `json:"status"`
		OrderDate    string               `json:"orderDate"`
		Total        float64              `json:"totalPrice"`
		Tickets      []historyTicket      `json:"tickets"`
		ExtraTickets []historyExtra       `json:"extraTickets"`
		Reservations []historyReservation `json:"reservations"`
		TravelCards  []struct {
			SellCancelID *int `json:"sellCancelId"`
		} `json:"travelCards"`
	} `json:"orderHistory"`
}

// historyExtra is an extra ticket: the ticket's fields, and what it is for.
type historyExtra struct {
	historyTicket
	Description string `json:"description"`
}

// departsOf is "YYYY-MM-DD HH:MM" from a trip date and a departure time.
func departsOf(tripDate, time string) string {
	if len(tripDate) < 10 {
		return ""
	}
	if len(time) >= 5 {
		return tripDate[:10] + " " + time[:5]
	}
	return tripDate[:10]
}

func fetchOrders(from, to string) ([]orderSummary, error) {
	var r orderHistoryResp
	q := urlValues("startDate", from)
	q.Set("endDate", to)
	if err := call("GET", "/Orders/GetOrdersByUser", q, nil, true, &r); err != nil {
		return nil, err
	}
	var out []orderSummary
	for _, o := range r.OrderHistory {
		s := orderSummary{OrderID: o.OrderID, Status: o.Status, Total: o.Total}
		if len(o.OrderDate) >= 10 {
			s.Date = o.OrderDate[:10]
		}
		// As the site: the codes show only for a paid order with nothing canceled.
		s.Paid = strings.EqualFold(o.Status, "paid")
		for _, t := range o.Tickets {
			s.Paid = s.Paid && t.SellCancelID == nil
		}
		for _, t := range o.ExtraTickets {
			s.Paid = s.Paid && t.SellCancelID == nil
		}
		for _, t := range o.TravelCards {
			s.Paid = s.Paid && t.SellCancelID == nil
		}
		for _, rv := range o.Reservations {
			s.Paid = s.Paid && rv.SellCancelID == nil
		}
		for _, t := range o.Tickets {
			tr := trip{
				Train: trainOf(t.TrainNo), From: t.Departure, To: t.Arrival, Class: t.ClassName,
				Passenger: strings.TrimSpace(t.FirstName + " " + t.LastName), Serial: t.Serial,
				Departs: departsOf(t.TripDate, t.DepartureTime), Canceled: t.SellCancelID != nil,
			}
			for _, rv := range t.Reservations {
				tr.Seat = rv.Seat.CarNumber + "/" + rv.Seat.Number
			}
			if s.Paid {
				tr.QR = ticketQR(t, false)
			}
			s.Trips = append(s.Trips, tr)
		}
		for _, t := range o.ExtraTickets {
			e := extraSummary{
				Train: trainOf(t.TrainNo), Description: t.Description,
				Departs: departsOf(t.TripDate, t.DepartureTime), Canceled: t.SellCancelID != nil,
			}
			if s.Paid {
				e.QR = ticketQR(t.historyTicket, true)
			}
			s.Extras = append(s.Extras, e)
		}
		for _, rv := range o.Reservations {
			r := reservationSummary{Train: trainOf(rv.TrainNumber), Departs: departsOf(rv.TripDate, ""), Canceled: rv.SellCancelID != nil}
			if s.Paid {
				r.QR = reservationQR(rv)
			}
			s.Reservations = append(s.Reservations, r)
		}
		out = append(out, s)
	}
	return out, nil
}

// upcoming says whether an order's first train leaves today or later.
func (o orderSummary) upcoming(now time.Time) bool {
	for _, t := range o.Trips {
		if len(t.Departs) >= 10 && t.Departs[:10] >= now.In(bucharest).Format("2006-01-02") {
			return true
		}
	}
	return false
}
