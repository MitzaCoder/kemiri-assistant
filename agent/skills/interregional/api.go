package main

// Client for the LotusTicket web API behind interregional.ro. Endpoints and
// constants come from the site's Angular bundle (environment module and the
// order/reservation/payment services).

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

const (
	defaultAPIBase = "https://lotusticket-web-api.icybush-21e1fb19.westeurope.azurecontainerapps.io/api"
	appName        = "IRC_WebApp"

	// Fixed values the web app sends for online sales.
	cardPaymentID  = 5
	onlineUserID   = 112
	onlineDeviceID = 1571

	minMinutesToBuy    = 15 // no sales closer than this to departure
	reservationMinutes = 10 // seat holds expire after this
	maxTickets         = 6  // per order
)

// apiBase can be pointed at a fake server (tests only) with IRC_API_BASE. Only
// one on this computer: the client sends the user's token there.
func apiBase() string {
	if b := os.Getenv("IRC_API_BASE"); b != "" && loopback(b) {
		return strings.TrimRight(b, "/")
	}
	return defaultAPIBase
}

func loopback(base string) bool {
	u, err := url.Parse(base)
	if err != nil {
		return false
	}
	ip := net.ParseIP(u.Hostname())
	return u.Hostname() == "localhost" || (ip != nil && ip.IsLoopback())
}

func apiHost() string {
	u, _ := url.Parse(apiBase())
	return u.Host
}

func apiPathPrefix() string {
	u, _ := url.Parse(apiBase())
	return u.Path
}

var httpClient = &http.Client{
	Timeout:   45 * time.Second,
	Transport: guardTransport{http.DefaultTransport},
	CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse // login inspects redirects itself
	},
}

// apiError is an error reported by the API in its errorResponses array.
type apiError struct {
	Code        int    `json:"errorCode"`
	TextCode    string `json:"errorTextCode"`
	Description string `json:"errorDescription"`
}

func (e apiError) Error() string {
	d := e.Description
	// Upstream failures echo internal request headers (incl. a bearer token).
	if i := strings.Index(d, "Headers:"); i >= 0 {
		d = strings.TrimSpace(d[:i])
	}
	return fmt.Sprintf("API error %s: %s", e.TextCode, d)
}

type errorEnvelope struct {
	ErrorResponses []apiError `json:"errorResponses"`
}

// call performs an API request. body (if non-nil) is sent as JSON; the
// response is decoded into out. withAuth adds the user's bearer token.
func call(method, path string, query url.Values, body any, withAuth bool, out any) error {
	raw, err := send(method, path, query, body, withAuth, "application/json")
	if err != nil {
		return err
	}
	var env errorEnvelope
	if json.Unmarshal(raw, &env) == nil && len(env.ErrorResponses) > 0 {
		return fail(exitRemote, "%s %s: %v", method, path, env.ErrorResponses[0])
	}
	if out == nil {
		return nil
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return fail(exitRemote, "%s %s: unexpected response", method, path)
	}
	return nil
}

// Match the media store's per-file limit. A missing PDF does not hide codes.
const maxPDFBytes = 10 * 1024 * 1024

func orderPDF(id int) []byte {
	raw, err := send("GET", "/Orders/DownloadOrder", urlValues("orderId", id), nil, true, "application/pdf, application/octet-stream")
	if err != nil || len(raw) > maxPDFBytes || !bytes.HasPrefix(raw, []byte("%PDF-")) {
		return nil
	}
	return raw
}

func send(method, path string, query url.Values, body any, withAuth bool, accept string) ([]byte, error) {
	u := apiBase() + path
	if len(query) > 0 {
		u += "?" + query.Encode()
	}
	var rd io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		rd = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, u, rd)
	if err != nil {
		return nil, err
	}
	if !loopback(apiBase()) {
		key, err := cachedWebsiteKey()
		if err != nil {
			return nil, err
		}
		req.Header.Set("Ocp-Apim-Subscription-Key", key)
	}
	req.Header.Set("Accept", accept)
	req.Header.Set("Origin", "https://interregional.ro")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if withAuth {
		tok, err := accessToken()
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		var be *blockedError
		if errors.As(err, &be) {
			return nil, fail(exitGuard, "%s", be.Error())
		}
		if errors.Is(err, errDryRun) {
			return nil, errDryRun
		}
		return nil, fail(exitRemote, "Network error contacting the train operator.")
	}
	defer resp.Body.Close()
	var reader io.Reader = resp.Body
	if path == "/Orders/DownloadOrder" {
		reader = io.LimitReader(reader, maxPDFBytes+1)
	}
	raw, err := io.ReadAll(reader)
	if err != nil {
		return nil, fail(exitRemote, "Network error contacting the train operator.")
	}
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		if !loopback(apiBase()) {
			// Refresh on the next command. Never automatically repeat a write.
			_ = os.Remove(websiteKeyPath())
			if !withAuth {
				return nil, fail(exitRemote, "The train operator rejected its website key. Retry the search to refresh it, or update the connector.")
			}
		}
		return nil, fail(exitAuth, "%s %s: HTTP %d — run `irc login`", method, path, resp.StatusCode)
	}
	if resp.StatusCode == http.StatusTooManyRequests {
		return nil, fail(exitRemote, "Train service rate limit (HTTP 429). Wait before retrying.")
	}
	if resp.StatusCode >= 300 {
		return nil, fail(exitRemote, "%s %s: HTTP %d", method, path, resp.StatusCode)
	}
	return raw, nil
}

// requestInfo is the envelope the API wants on train/reservation calls.
type requestInfo struct {
	RequestID            string `json:"requestId"`
	AppName              string `json:"appName"`
	RequestedServiceName string `json:"requestedServiceName"`
	RequestDate          string `json:"requestDate"`
	SecurityField        string `json:"securityField"`
}

func newRequestInfo(service string) requestInfo {
	id := uuid4()
	ts := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	return requestInfo{id, appName, service, ts, id + ts}
}

func uuid4() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:])
}

func jsonUnmarshal(raw []byte, v any) error { return json.Unmarshal(raw, v) }

// ---- Public data --------------------------------------------------------

type apiStation struct {
	ID   int    `json:"stationId"`
	Name string `json:"stationName"`
}

func fetchStations() ([]apiStation, error) {
	var r struct {
		Stations []apiStation `json:"stations"`
	}
	err := call("GET", "/stations/getStations", nil, nil, false, &r)
	return r.Stations, err
}

type apiTime struct {
	Time string `json:"time"` // HH:MM:SS
	Day  int    `json:"day"`  // days after the trip date
}

type apiStop struct {
	ID          string  `json:"id"`
	StationName string  `json:"stationName"`
	Arrival     apiTime `json:"arrival"`
	Departure   apiTime `json:"departure"`
	Distance    float64 `json:"distance"`
}

type apiTrip struct {
	Departure apiStop `json:"departure"`
	Arrival   apiStop `json:"arrival"`
	TripDate  string  `json:"tripDate"` // 2026-10-01T00:00:00
	Time      int64   `json:"time"`     // ms
	Distance  float64 `json:"distance"`
	Tier      struct {
		ID   string `json:"id"` // "tier-2"
		Name string `json:"name"`
	} `json:"tier"`
	Train   string `json:"train"`   // public number, "16595"
	TrainID string `json:"trainId"` // internal id, "2519"
	Route   struct {
		ID   string `json:"id"` // "route-58"
		Name string `json:"name"`
	} `json:"route"`
	Stops []apiStop `json:"stops"`
}

type apiSolution struct {
	Source      string    `json:"source"`
	Destination string    `json:"destination"`
	Time        int64     `json:"time"`
	Transfers   int       `json:"transfers"` // 1 = direct
	Trips       []apiTrip `json:"trips"`
}

// fetchSolutions searches itineraries. The API takes station *names*.
func fetchSolutions(from, to, date string) ([]apiSolution, error) {
	var r struct {
		Solutions []apiSolution `json:"solutions"`
	}
	q := url.Values{"departure": {from}, "arrival": {to}, "tripDate": {date}}
	err := call("GET", "/solutions/getSolutions", q, nil, false, &r)
	return r.Solutions, err
}

type apiClassName struct {
	ClassNameID            *int   `json:"classNameId"` // null for bicycles
	Name                   string `json:"name"`
	IsDefault              bool   `json:"isDefault"`
	IsReservationMandatory bool   `json:"isReservationMandatory"`
	IsCurrentlyAvailable   bool   `json:"isCurrentlyAvailable"`
}

type apiTrainClasses struct {
	ID         string         `json:"id"`
	Number     string         `json:"number"`
	ClassNames []apiClassName `json:"classNames"`
	Tier       struct {
		ID   int    `json:"id"`
		Name string `json:"name"`
	} `json:"tier"`
}

func fetchTrainClasses(trainIDs []string, tripDate string) (map[string]apiTrainClasses, error) {
	q := url.Values{"tripDate": {tripDate}}
	for _, id := range trainIDs {
		q.Add("trainIds", id)
	}
	var r struct {
		TrainClassNames []apiTrainClasses `json:"trainClassNames"`
	}
	if err := call("GET", "/classNames/getTrainClassNames", q, nil, false, &r); err != nil {
		return nil, err
	}
	m := map[string]apiTrainClasses{}
	for _, t := range r.TrainClassNames {
		m[t.ID] = t
	}
	return m, nil
}

type apiDiscount struct {
	ID           int    `json:"discountId"`
	Name         string `json:"name"`
	RequireLegit bool   `json:"requireLegit"`
	RequireCnp   bool   `json:"requireCnp"`
}

func fetchDiscounts() ([]apiDiscount, error) {
	var r struct {
		Discounts []apiDiscount `json:"discounts"`
	}
	err := call("GET", "/discounts/getOnlineTicketDiscounts", nil, nil, false, &r)
	return r.Discounts, err
}

type apiPrice struct {
	PriceID   int     `json:"priceId"`
	MinOffset int     `json:"minOffset"`
	MaxOffset int     `json:"maxOffset"`
	Income    float64 `json:"income"`   // what the passenger pays, lei
	Discount  float64 `json:"discount"` // lei off the full fare
}

func fetchPrice(classID int, distance float64, tierID int, tripDate string, discountID int) (apiPrice, error) {
	q := url.Values{
		"classId":    {fmt.Sprint(classID)},
		"distance":   {fmt.Sprint(distance)},
		"tierId":     {fmt.Sprint(tierID)},
		"tripDate":   {tripDate},
		"discountId": {fmt.Sprint(discountID)},
		"isSeated":   {"false"},
	}
	var r struct {
		TicketPrice *apiPrice `json:"ticketPrice"`
	}
	if err := call("GET", "/Prices/getAvailableTicketPrice", q, nil, false, &r); err != nil {
		return apiPrice{}, err
	}
	if r.TicketPrice == nil {
		return apiPrice{}, fail(exitNoData, "no price for class %d, %.1f km", classID, distance)
	}
	return *r.TicketPrice, nil
}

type apiSeat struct {
	ID           int    `json:"id"`
	Number       string `json:"number"`
	Row          int    `json:"row"`
	Column       int    `json:"column"`
	SeatProperty struct {
		IsWindowed              bool `json:"isWindowed"`
		IsFacedTowardFrontOfCar bool `json:"isFacedTowardFrontOfCar"`
		HasTable                bool `json:"hasTable"`
	} `json:"seatProperty"`
	IsReserved bool `json:"isReserved"`
	ClassName  struct {
		ClassNameID int    `json:"classNameId"`
		Name        string `json:"name"`
	} `json:"className"`
}

type apiCar struct {
	Number string `json:"number"`
	Cabins []struct {
		Number string    `json:"number"`
		Seats  []apiSeat `json:"seats"`
	} `json:"cabins"`
}

func fetchSeatMap(trainID, fromID, toID int, tripDate string) ([]apiCar, error) {
	body := map[string]any{
		"tripDate":    tripDate,
		"trainId":     trainID,
		"departureId": fromID,
		"arrivalId":   toID,
		"requestInfo": newRequestInfo("GetTrainSeats"),
	}
	var r struct {
		TrainSeatResponse struct {
			TrainSeats struct {
				Cars []apiCar `json:"cars"`
			} `json:"trainSeats"`
		} `json:"trainSeatResponse"`
	}
	err := call("POST", "/trains/getSeatsAvailability", nil, body, false, &r)
	return r.TrainSeatResponse.TrainSeats.Cars, err
}
