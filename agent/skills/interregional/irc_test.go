package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// ---- Guard --------------------------------------------------------------

func TestClassify(t *testing.T) {
	cases := []struct {
		method, path string
		want         effect
	}{
		{"GET", "/stations/getStations", effectRead},
		{"GET", "/solutions/getSolutions", effectRead},
		{"GET", "/Customers/GetCustomer", effectRead},
		{"POST", "/trains/getSeatsAvailability", effectRead},
		{"POST", "/Prices/GetAvailableExtraTicketPrice", effectRead},
		{"POST", "/Orders/AddOrder", effectWrite},
		{"POST", "/reservations/make", effectWrite},
		{"POST", "/reservations/delete", effectWrite},
		{"PUT", "/Customers/UpdateCustomer", effectWrite},
		{"DELETE", "/deleteLegitimation", effectWrite},
		{"GET", "/Orders/RecalculateOrder", effectWrite},
		{"POST", "/payment/netopiaPayment", effectPayment},
		{"POST", "/payment/netopiaRefund", effectPayment},
		{"GET", "/payment/anything", effectPayment},
	}
	for _, c := range cases {
		if got := classify(c.method, c.path); got != c.want {
			t.Errorf("classify(%s %s) = %v, want %v", c.method, c.path, got, c.want)
		}
	}
}

// A read command must not be able to create an order, and only the payment
// level may reach /payment.
func TestGuardBlocks(t *testing.T) {
	defer restoreGuard(allowedEffect, dryRun)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("request reached the server: %s %s", r.Method, r.URL.Path)
	}))
	defer srv.Close()
	t.Setenv("IRC_API_BASE", srv.URL+"/api")

	allowedEffect, dryRun = effectRead, false
	err := call("POST", "/Orders/AddOrder", nil, map[string]any{}, false, nil)
	if err == nil || !strings.Contains(err.Error(), "guard: blocked") {
		t.Fatalf("AddOrder from a read command: got %v, want a guard block", err)
	}
	allowedEffect = effectWrite
	if err := call("POST", "/payment/netopiaPayment", nil, map[string]any{}, false, nil); err == nil ||
		!strings.Contains(err.Error(), "guard: blocked") {
		t.Fatalf("payment from a write command: got %v, want a guard block", err)
	}
}

func TestGuardDryRunCapturesInsteadOfSending(t *testing.T) {
	defer restoreGuard(allowedEffect, dryRun)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("dry run sent a request: %s %s", r.Method, r.URL.Path)
	}))
	defer srv.Close()
	t.Setenv("IRC_API_BASE", srv.URL+"/api")

	allowedEffect, dryRun, dryRunLog = effectWrite, true, nil
	err := call("POST", "/Orders/AddOrder", nil, map[string]any{"tickets": 1}, false, nil)
	if !errDry(err) {
		t.Fatalf("got %v, want the dry-run sentinel", err)
	}
	if len(dryRunLog) != 1 || dryRunLog[0].Path != "/Orders/AddOrder" || dryRunLog[0].Effect != "write" {
		t.Fatalf("dry-run log = %+v", dryRunLog)
	}
}

// Reads still go through in dry-run: the agent needs to see prices and seats.
func TestDryRunAllowsReads(t *testing.T) {
	defer restoreGuard(allowedEffect, dryRun)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"stations":[{"stationId":1,"stationName":"Sinaia"}]}`))
	}))
	defer srv.Close()
	t.Setenv("IRC_API_BASE", srv.URL+"/api")
	allowedEffect, dryRun = effectRead, true
	st, err := fetchStations()
	if err != nil || len(st) != 1 || st[0].Name != "Sinaia" {
		t.Fatalf("fetchStations() = %v, %v", st, err)
	}
}

func restoreGuard(e effect, d bool) func() {
	return func() { allowedEffect, dryRun, dryRunLog = e, d, nil }
}

// ---- Payment confirmation ----------------------------------------------

func TestConfirmTokenBindsOrderAndAmount(t *testing.T) {
	t.Setenv("IRC_STATE_DIR", t.TempDir())
	base, err := confirmToken(421242, 61.50)
	if err != nil {
		t.Fatal(err)
	}
	same, _ := confirmToken(421242, 61.50)
	if base != same {
		t.Error("token is not stable for the same order and amount")
	}
	if other, _ := confirmToken(421242, 61.51); other == base {
		t.Error("token must change when the amount changes")
	}
	if other, _ := confirmToken(421243, 61.50); other == base {
		t.Error("token must change when the order changes")
	}
}

// ---- Stations -----------------------------------------------------------

func TestFoldAndMatch(t *testing.T) {
	if got := fold("Bucureşti Nord Gr.A"); got != "bucuresti nord gr a" {
		t.Errorf("fold = %q", got)
	}
	all := []station{
		{643, "Bucuresti Nord Gr.A"}, {646, "Sinaia"}, {223, "Cluj Napoca"},
		{225, "Cluj Napoca Est"}, {224, "Clujana h."},
	}
	if m := matchStations(all, "bucurești nord"); len(m) == 0 || m[0].ID != 643 {
		t.Errorf("diacritics/partial match failed: %+v", m)
	}
	if m := matchStations(all, "cluj napoca"); len(m) == 0 || m[0].ID != 223 {
		t.Errorf("exact name must win over longer ones: %+v", m)
	}
}

func TestResolveStationAmbiguity(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("IRC_STATE_DIR", dir)
	raw, _ := json.Marshal([]station{{223, "Cluj Napoca"}, {225, "Cluj Napoca Est"}, {224, "Clujana h."}})
	if err := os.WriteFile(filepath.Join(dir, "stations.json"), raw, 0o644); err != nil {
		t.Fatal(err)
	}
	if s, err := resolveStation("Cluj Napoca"); err != nil || s.ID != 223 {
		t.Errorf("exact = %v, %v", s, err)
	}
	if _, err := resolveStation("cluj"); err == nil || !strings.Contains(err.Error(), "ambiguous") {
		t.Errorf("want an ambiguity error listing candidates, got %v", err)
	}
	if _, err := resolveStation("Brasov"); err == nil || !strings.Contains(err.Error(), "no Interregional station") {
		t.Errorf("want a not-found error, got %v", err)
	}
}

// ---- Seat model ---------------------------------------------------------

// A 2+2 car: columns 1,2 | 3,4 with the aisle in the middle.
func testCar() []apiCar {
	seat := func(id int, num string, row, col int, window, table, front, taken bool) apiSeat {
		var s apiSeat
		s.ID, s.Number, s.Row, s.Column = id, num, row, col
		s.SeatProperty.IsWindowed, s.SeatProperty.HasTable = window, table
		s.SeatProperty.IsFacedTowardFrontOfCar = front
		s.IsReserved = taken
		s.ClassName.ClassNameID, s.ClassName.Name = 2, "2"
		return s
	}
	return []apiCar{{
		Number: "2",
		Cabins: []struct {
			Number string    `json:"number"`
			Seats  []apiSeat `json:"seats"`
		}{{
			Number: "1",
			Seats: []apiSeat{
				// row 1 faces the car back, row 2 faces the front: a bay.
				seat(1, "11", 1, 1, true, true, false, false),
				seat(2, "13", 1, 2, false, false, false, false),
				seat(3, "17", 1, 3, false, false, false, true),
				seat(4, "15", 1, 4, true, true, false, false),
				seat(5, "12", 2, 1, true, true, true, false),
				seat(6, "18", 2, 2, false, false, true, false),
				seat(7, "14", 2, 3, false, false, true, false),
				seat(8, "16", 2, 4, true, true, true, false),
			},
		}},
	}}
}

func TestSeatFeatures(t *testing.T) {
	cars := buildCars(testCar())
	if len(cars) != 1 || len(cars[0].Seats) != 8 {
		t.Fatalf("built %d cars", len(cars))
	}
	by := map[string]*seat{}
	for _, s := range cars[0].Seats {
		by[s.Number] = s
	}
	if !by["11"].Window || by["11"].Aisle {
		t.Error("column 1 must be a window seat, not an aisle seat")
	}
	if !by["13"].Aisle || by["13"].Window {
		t.Error("column 2 must be the aisle seat")
	}
	if !by["17"].Aisle {
		t.Error("column 3 must be the aisle seat on the other side")
	}
	if !by["11"].EndRow || !by["12"].EndRow {
		t.Error("the only two rows are both end rows")
	}
	if by["11"].NeighFree != true {
		t.Error("11's neighbour 13 is free")
	}
	if by["15"].NeighFree != false {
		t.Error("15's neighbour 17 is taken, so NeighFree must be false")
	}
	if by["17"].Free {
		t.Error("17 is reserved")
	}
}

func TestArrangementDetection(t *testing.T) {
	cars := buildCars(testCar())
	by := map[string]*seat{}
	for _, s := range cars[0].Seats {
		by[s.Number] = s
	}
	cases := []struct {
		name string
		g    []*seat
		want string
	}{
		{"same side, adjacent", []*seat{by["11"], by["13"]}, "side-by-side"},
		{"facing across the table", []*seat{by["11"], by["12"]}, "face-to-face"},
		{"across the aisle", []*seat{by["13"], by["17"]}, "same-row"},
		{"single", []*seat{by["11"]}, "single"},
		{"a whole bay", []*seat{by["11"], by["13"], by["12"], by["18"]}, "face-to-face"},
	}
	for _, c := range cases {
		if got := arrangementOf(c.g); got != c.want {
			t.Errorf("%s: arrangementOf = %q, want %q", c.name, got, c.want)
		}
	}
}

func TestPickRespectsRequireAndCount(t *testing.T) {
	cars := buildCars(testCar())
	computeCabinFree(cars)
	r := rules{Count: 2, Class: 2, Arrangement: "side-by-side", Require: []string{"window"}}
	if err := r.normalize(2); err != nil {
		t.Fatal(err)
	}
	cands, eligible := pick(cars, r)
	if eligible != 4 { // 11, 15, 12, 16 are free window seats
		t.Errorf("eligible = %d, want 4", eligible)
	}
	// No two window seats sit side by side in a 2+2 car.
	if len(cands) != 0 {
		t.Errorf("want no candidate, got %+v", cands[0].Seats)
	}

	r = rules{Count: 2, Class: 2, Arrangement: "face-to-face", Require: []string{"window"}}
	if err := r.normalize(2); err != nil {
		t.Fatal(err)
	}
	cands, _ = pick(cars, r)
	if len(cands) == 0 {
		t.Fatal("facing window seats must exist (11 and 12)")
	}
	for _, c := range cands {
		if len(c.Seats) != 2 {
			t.Errorf("candidate has %d seats, want 2", len(c.Seats))
		}
		for _, ref := range c.Seats {
			if n := strings.TrimPrefix(ref, "2/"); !by(cars, n).Window {
				t.Errorf("seat %s does not meet the window requirement", ref)
			}
		}
	}
}

func by(cars []car, number string) *seat {
	for _, c := range cars {
		for _, s := range c.Seats {
			if s.Number == number {
				return s
			}
		}
	}
	return &seat{}
}

// Taken seats must never be offered.
func TestPickNeverOffersTakenSeats(t *testing.T) {
	cars := buildCars(testCar())
	computeCabinFree(cars)
	r := rules{Count: 1, Class: 2, Arrangement: "any"}
	if err := r.normalize(2); err != nil {
		t.Fatal(err)
	}
	cands, _ := pick(cars, r)
	for _, c := range cands {
		for _, ref := range c.Seats {
			if ref == "2/17" {
				t.Error("offered seat 17, which is reserved")
			}
		}
	}
}

// Ranked preferences: the first one dominates the rest.
func TestPreferenceOrderMatters(t *testing.T) {
	cars := buildCars(testCar())
	computeCabinFree(cars)
	run := func(prefer ...string) string {
		r := rules{Count: 1, Class: 2, Arrangement: "any", Prefer: prefer}
		if err := r.normalize(2); err != nil {
			t.Fatal(err)
		}
		c, _ := pick(cars, r)
		if len(c) == 0 {
			t.Fatalf("no candidate for prefer=%v", prefer)
		}
		return c[0].Seats[0]
	}
	if got := run("aisle"); by(cars, strings.TrimPrefix(got, "2/")).Aisle != true {
		t.Errorf("prefer aisle chose %s", got)
	}
	if got := run("window"); by(cars, strings.TrimPrefix(got, "2/")).Window != true {
		t.Errorf("prefer window chose %s", got)
	}
}

func TestUnknownFeatureIsRejected(t *testing.T) {
	r := rules{Count: 1, Prefer: []string{"panoramic"}}
	err := r.normalize(2)
	if err == nil || !strings.Contains(err.Error(), "unknown seat feature") {
		t.Errorf("got %v, want an unknown-feature error", err)
	}
}

func TestFeatureAliases(t *testing.T) {
	r := rules{Count: 1, Prefer: []string{"geam", "quiet"}, Avoid: []string{"door"}}
	if err := r.normalize(2); err != nil {
		t.Fatal(err)
	}
	if r.Prefer[0] != "window" || r.Prefer[1] != "neighbour-free" || r.Avoid[0] != "end-row" {
		t.Errorf("aliases not applied: %+v", r)
	}
}

// ---- Cart ---------------------------------------------------------------

func testCart() *cart {
	l := leg{
		Train: "16595", TrainID: 2519, Tier: "InterRegio", TierID: 2,
		From: "Bucuresti Nord Gr.A", FromID: 643, To: "Sinaia", ToID: 646,
		Departs: "2026-10-01 17:30", Arrives: "2026-10-01 19:18",
		DistanceKM: 121.245, TripDate: "2026-10-01T00:00:00", SeatMap: true,
	}
	return &cart{
		From: l.From, To: l.To, Date: "2026-10-01",
		Legs: []cartLeg{{leg: l, Class: 2, SeatRefs: []string{"4/12"}, SeatIDs: []int{334}}},
		// A fictional passenger: the tests and the box's files name no one real.
		Passengers: []passenger{{FirstName: "Andrei", LastName: "Ionescu", DiscountID: 1, Discount: "intreg"}},
	}
}

func TestCartStatusProgression(t *testing.T) {
	c := testCart()
	if got := c.status(); got != "ready to order" {
		t.Errorf("status = %q", got)
	}
	c.Passengers = nil
	if got := c.status(); got != "needs passengers" {
		t.Errorf("status without passengers = %q", got)
	}
	c = testCart()
	c.Legs[0].SeatIDs = nil
	if got := c.status(); got != "needs seats" {
		t.Errorf("status without seats = %q", got)
	}
	c = testCart()
	c.OrderID = 421242
	c.Reservations = []heldSeat{{ID: 1, Car: "4", Seat: "12", Ref: "4/12"}}
	if got := c.status(); got != "ordered (unpaid)" {
		t.Errorf("status after ordering = %q", got)
	}
	c.Reservations = nil
	if got := c.status(); got != "ordered, seats released" {
		t.Errorf("status after release = %q", got)
	}
	c.PaymentURL = "https://example.invalid/pay"
	if got := c.status(); got != "payment page ready" {
		t.Errorf("status with a payment page = %q", got)
	}
}

func TestBuildOrderPayload(t *testing.T) {
	defer restoreGuard(allowedEffect, dryRun)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"ticketPrice":{"priceId":1000,"minOffset":120,"maxOffset":140,"income":55,"discount":0}}`))
	}))
	defer srv.Close()
	t.Setenv("IRC_API_BASE", srv.URL+"/api")
	allowedEffect, dryRun = effectRead, false

	req, err := buildOrder(testCart())
	if err != nil {
		t.Fatal(err)
	}
	if len(req.Tickets) != 1 || len(req.Tickets[0].Trips) != 1 {
		t.Fatalf("payload = %+v", req)
	}
	tr := req.Tickets[0].Trips[0]
	if tr.TrainID != 2519 || tr.Departure.ID != 643 || tr.Arrival.ID != 646 {
		t.Errorf("trip ids wrong: %+v", tr)
	}
	if tr.Price.PriceID != 1000 || tr.Price.Income != 55 {
		t.Errorf("price wrong: %+v", tr.Price)
	}
	if req.Tickets[0].Discount.DiscountID != 1 || req.Tickets[0].FirstName != "Andrei" {
		t.Errorf("passenger wrong: %+v", req.Tickets[0])
	}
}

func TestBuildReservationsOneRequestPerLeg(t *testing.T) {
	c := testCart()
	c.OrderID, c.TicketIDs = 421242, []int{12508048}
	rs := buildReservations(c)
	if len(rs) != 1 {
		t.Fatalf("got %d reservation requests, want 1", len(rs))
	}
	r := rs[0]
	if r.OrderID != 421242 || r.TrainID != 2519 || r.ClassNameID != 2 {
		t.Errorf("reservation header wrong: %+v", r)
	}
	if len(r.PassengersInformation) != 1 {
		t.Fatalf("passengers = %+v", r.PassengersInformation)
	}
	p := r.PassengersInformation[0]
	if p.PrefferedSeatID != 334 || p.TicketID != 12508048 || p.FullName != "Andrei Ionescu" {
		t.Errorf("passenger info wrong: %+v", p)
	}
	if r.PaymentMethodID != cardPaymentID || r.UserID != onlineUserID || r.DeviceID != onlineDeviceID {
		t.Errorf("fixed online-sale fields wrong: %+v", r)
	}
	if r.RequestInfo.SecurityField != r.RequestInfo.RequestID+r.RequestInfo.RequestDate {
		t.Error("securityField must be requestId+requestDate")
	}
}

func TestParsePassengers(t *testing.T) {
	d := []apiDiscount{{ID: 1, Name: "intreg"}, {ID: 5, Name: "copii"}}
	ps, err := parsePassengers([]string{"Ion Popescu", "Ana Maria Popescu:copii"}, d)
	if err != nil {
		t.Fatal(err)
	}
	if ps[0].FirstName != "Ion" || ps[0].LastName != "Popescu" || ps[0].DiscountID != 1 {
		t.Errorf("adult = %+v", ps[0])
	}
	if ps[1].FirstName != "Ana" || ps[1].LastName != "Maria Popescu" || ps[1].DiscountID != 5 {
		t.Errorf("child = %+v", ps[1])
	}
	if _, err := parsePassengers([]string{"X:student"}, d); err == nil ||
		!strings.Contains(err.Error(), "unknown discount") {
		t.Errorf("want an unknown-discount error, got %v", err)
	}
}

func TestCartRejectsTripsTooCloseToDeparture(t *testing.T) {
	c := testCart()
	c.Legs[0].Departs = "2020-01-01 10:00" // long past
	if err := c.checkSellable(); err == nil || !strings.Contains(err.Error(), "sales close") {
		t.Errorf("want a sales-closed error, got %v", err)
	}
}

func TestAPIErrorHidesInternalHeaders(t *testing.T) {
	e := apiError{TextCode: "InternalServerError",
		Description: "Error: boom, RequestUri: 'https://x/api', Headers:\n{ Authorization: Bearer secret }"}
	if strings.Contains(e.Error(), "secret") || strings.Contains(e.Error(), "Bearer") {
		t.Errorf("upstream token leaked into the error: %s", e.Error())
	}
}

func TestReadPrivateJSONRejectsLooseModes(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "credentials.json")
	if err := os.WriteFile(p, []byte(`{"email":"a@b.c","password":"x"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	var c credentials
	if err := readPrivateJSON(p, &c); err == nil || !strings.Contains(err.Error(), "chmod 600") {
		t.Errorf("want a permissions error, got %v", err)
	}
	if err := os.Chmod(p, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := readPrivateJSON(p, &c); err != nil || c.Email != "a@b.c" {
		t.Errorf("readPrivateJSON = %v, %+v", err, c)
	}
}

func TestParseDate(t *testing.T) {
	if _, err := parseDate("2026-10-01"); err != nil {
		t.Error(err)
	}
	if _, err := parseDate("01.10.2026"); err == nil {
		t.Error("dd.MM.yyyy must be rejected: the API wants YYYY-MM-DD")
	}
	today, _ := parseDate("today")
	plus0, _ := parseDate("+0")
	if today != plus0 {
		t.Errorf("today = %s but +0 = %s", today, plus0)
	}
}

func TestParseOptsRequiresValues(t *testing.T) {
	o, err := parseOpts([]string{"a", "--train", "16595", "--direct", "b", "--class=1"})
	if err != nil {
		t.Fatal(err)
	}
	if len(o.pos) != 2 || o.pos[0] != "a" || o.pos[1] != "b" {
		t.Errorf("positional = %v", o.pos)
	}
	if o.get("train", "") != "16595" || !o.has("direct") || o.get("class", "") != "1" {
		t.Errorf("flags = %+v", o.flags)
	}
	if _, err := parseOpts([]string{"--train"}); err == nil {
		t.Error("a flag without its value must be an error")
	}
	// An unknown flag must not be treated as a value flag and swallow the
	// word after it.
	if o, err := parseOpts([]string{"--frobnicate", "Brasov"}); err == nil || len(o.pos) != 0 {
		t.Errorf("unknown flag: err=%v pos=%v", err, o.pos)
	}
	// A known value flag still takes the next word.
	if o, err := parseOpts([]string{"--after", "08:00", "Sinaia"}); err != nil || len(o.pos) != 1 || o.pos[0] != "Sinaia" {
		t.Errorf("value flag: %+v %v", o, err)
	}
}

// ---- End to end against a fake operator ---------------------------------

// fakeOperator mimics the API with fictional identifiers:
// the fare is 22 lei, the seat reservation adds 6.50, and only the order
// history reports the real total. It fails the test if payment is reached
// when it should not be.
type fakeOperator struct {
	t          *testing.T
	total      float64
	seat       string // car/number held on the order
	status     string
	paymentHit bool
}

func (f *fakeOperator) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	p := strings.TrimPrefix(r.URL.Path, "/api")
	switch {
	case strings.HasPrefix(p, "/Prices/getAvailableTicketPrice"):
		_, _ = w.Write([]byte(`{"ticketPrice":{"priceId":988,"minOffset":50,"maxOffset":60,"income":22,"discount":0}}`))
	case p == "/Orders/AddOrder":
		_, _ = w.Write([]byte(`{"order":{"orderId":10101,"tickets":[{"ticketId":20202}]}}`))
	case p == "/reservations/make":
		_, _ = w.Write([]byte(`{"reservationResponse":{"reservations":[{"id":30303,"price":6.5}]}}`))
	case p == "/Orders/RecalculateOrder":
		_, _ = w.Write([]byte(`{}`)) // shape unknown: must not be relied on
	case p == "/Orders/GetOrdersByUser":
		car, num, _ := strings.Cut(f.seat, "/")
		res := "[]"
		if f.seat != "" {
			res = fmt.Sprintf(`[{"id":30303,"price":6.5,"seat":{"number":%q,"carNumber":%q}}]`, num, car)
		}
		fmt.Fprintf(w, `{"orderHistory":[{"orderId":10101,"status":%q,"totalPrice":%.2f,"tickets":[{"ticketId":20202,"reservations":%s}]}]}`,
			f.status, f.total, res)
	case strings.HasPrefix(p, "/payment/"):
		f.paymentHit = true
		_, _ = w.Write([]byte(`{"netopiaPayment":{"paymentURL":"https://example.invalid/pay"}}`))
	default:
		f.t.Errorf("unexpected request %s %s", r.Method, p)
		w.WriteHeader(404)
	}
}

func setupFakeOperator(t *testing.T) (*fakeOperator, string) {
	t.Helper()
	f := &fakeOperator{t: t, total: 28.5, seat: "4/12", status: "Created"}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	state, cfg := t.TempDir(), t.TempDir()
	t.Setenv("IRC_API_BASE", srv.URL+"/api")
	t.Setenv("IRC_STATE_DIR", state)
	t.Setenv("IRC_CONFIG_DIR", cfg)
	t.Setenv("IRC_CART", filepath.Join(state, "cart.json"))
	t.Setenv("IRC_ALLOW_PAYMENT", "")
	tc := tokenCache{AccessToken: "fake", AccessExpires: time.Now().Add(time.Hour)}
	if err := writePrivateJSON(tokenPath(), tc); err != nil {
		t.Fatal(err)
	}
	c := testCart()
	c.Legs[0].Departs = time.Now().Add(72 * time.Hour).In(bucharest).Format("2006-01-02 15:04")
	if err := c.save(); err != nil {
		t.Fatal(err)
	}
	return f, state
}

func TestOrderTakesAmountAndSeatsFromServer(t *testing.T) {
	defer restoreGuard(allowedEffect, dryRun)
	allowedEffect, dryRun = effectRead, false
	f, _ := setupFakeOperator(t)
	if err := cmdCartOrder(opts{}); err != nil {
		t.Fatal(err)
	}
	c, err := loadCart()
	if err != nil {
		t.Fatal(err)
	}
	if c.Amount != 28.5 {
		t.Errorf("amount = %.2f, want 28.50 (fare 22 + reservation 6.50 from the server)", c.Amount)
	}
	if len(c.Reservations) != 1 || c.Reservations[0].Ref != "4/12" {
		t.Errorf("reservations = %+v, want seat 4/12 read back from the order", c.Reservations)
	}
	if f.paymentHit {
		t.Fatal("cart order reached the payment API")
	}
}

func TestPayRefusesWhenServerDisagrees(t *testing.T) {
	defer restoreGuard(allowedEffect, dryRun)
	for _, tc := range []struct {
		name   string
		mutate func(*fakeOperator)
		want   string
	}{
		{"amount changed", func(f *fakeOperator) { f.total = 35 }, "amount changed"},
		{"seats released", func(f *fakeOperator) { f.seat = "" }, "no longer holds seats"},
		{"already paid", func(f *fakeOperator) { f.status = "Paid" }, "not awaiting payment"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			allowedEffect, dryRun = effectRead, false
			f, _ := setupFakeOperator(t)
			if err := cmdCartOrder(opts{}); err != nil {
				t.Fatal(err)
			}
			c, _ := loadCart()
			token, _ := confirmToken(c.OrderID, c.Amount)
			tc.mutate(f)
			t.Setenv("IRC_ALLOW_PAYMENT", "1")
			allowedEffect = effectRead
			err := cmdCartPay(opts{flags: map[string]string{"confirm": token}, set: map[string]bool{"confirm": true}})
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("got %v, want an error containing %q", err, tc.want)
			}
			if f.paymentHit {
				t.Error("payment API was called despite the mismatch")
			}
		})
	}
}

// With everything consistent, pay does reach the (fake) payment API — the
// gates are not simply always closed.
func TestPayProceedsWhenAllGatesPass(t *testing.T) {
	defer restoreGuard(allowedEffect, dryRun)
	allowedEffect, dryRun = effectRead, false
	f, _ := setupFakeOperator(t)
	if err := cmdCartOrder(opts{}); err != nil {
		t.Fatal(err)
	}
	c, _ := loadCart()
	token, _ := confirmToken(c.OrderID, c.Amount)
	t.Setenv("IRC_ALLOW_PAYMENT", "1")
	allowedEffect = effectRead
	if err := cmdCartPay(opts{flags: map[string]string{"confirm": token}, set: map[string]bool{"confirm": true}}); err != nil {
		t.Fatal(err)
	}
	if !f.paymentHit {
		t.Error("payment API not reached although every gate passed")
	}
}

// The two gates that keep a mistaken or stale call from starting a payment
// page stay closed: no environment opt-in, no fresh token.
func TestPayRefusesWithoutOptInOrFreshToken(t *testing.T) {
	defer restoreGuard(allowedEffect, dryRun)
	for _, tc := range []struct {
		name    string
		env     string
		token   bool
		wantErr string
	}{
		{"no opt-in", "", true, "IRC_ALLOW_PAYMENT=1"},
		{"no token", "1", false, "--confirm token"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			allowedEffect, dryRun = effectRead, false
			f, _ := setupFakeOperator(t)
			if err := cmdCartOrder(opts{}); err != nil {
				t.Fatal(err)
			}
			c, _ := loadCart()
			token, _ := confirmToken(c.OrderID, c.Amount)
			if !tc.token {
				token = "stale"
			}
			t.Setenv("IRC_ALLOW_PAYMENT", tc.env)
			allowedEffect = effectRead
			err := cmdCartPay(opts{flags: map[string]string{"confirm": token}, set: map[string]bool{"confirm": true}})
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Errorf("got %v, want an error containing %q", err, tc.wantErr)
			}
			if f.paymentHit {
				t.Error("payment API was called although a gate was closed")
			}
		})
	}
}

// `cart pay` hands the operator's payment page over as a card: the order and
// the amount, for the user to tap and pay on. No card file is involved at
// all, and neither the token nor any card field reaches the card.
func TestPayHandsOverThePaymentPage(t *testing.T) {
	defer restoreGuard(allowedEffect, dryRun)
	allowedEffect, dryRun = effectRead, false
	setupFakeOperator(t)
	out := captureWidgets(t)
	if err := cmdCartOrder(opts{}); err != nil {
		t.Fatal(err)
	}
	c, _ := loadCart()
	token, _ := confirmToken(c.OrderID, c.Amount)
	t.Setenv("IRC_ALLOW_PAYMENT", "1")
	allowedEffect = effectRead
	if err := cmdCartPay(opts{flags: map[string]string{"confirm": token}, set: map[string]bool{"confirm": true}}); err != nil {
		t.Fatal(err)
	}
	cards := widgetCards(t, out.String())
	if len(cards) != 2 {
		t.Fatalf("got %d cards, want the order then the payment page", len(cards))
	}
	pay := cards[1]
	if pay["type"] != "train.payment" || pay["url"] != "https://example.invalid/pay" ||
		pay["amount_lei"] != 28.5 || pay["order_id"] != float64(10101) {
		t.Errorf("payment card = %v", pay)
	}
	if pay["from"] != "Bucuresti Nord Gr.A" || pay["to"] != "Sinaia" || pay["hold_until"] == "" {
		t.Errorf("payment card = %v", pay)
	}
	if len(cards[0]["passengers"].([]any)) != 1 {
		t.Errorf("order card = %v", cards[0])
	}
	for _, secret := range []string{token, "confirm", "cvv", "budget_lei", "4111"} {
		if strings.Contains(out.String(), secret) {
			t.Errorf("payment card carries %q: %s", secret, out.String())
		}
	}
}

// ---- Widgets -------------------------------------------------------------

func captureWidgets(t *testing.T) *strings.Builder {
	t.Helper()
	var b strings.Builder
	widgetOut = &b
	t.Setenv("KEMIRI_ASSISTANT_WIDGETS", "1")
	t.Cleanup(func() { widgetOut = os.Stderr })
	return &b
}

func widgetCards(t *testing.T, out string) []map[string]any {
	t.Helper()
	var cards []map[string]any
	for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
		raw, ok := strings.CutPrefix(line, widgetPrefix)
		if !ok {
			t.Fatalf("not a widget line: %q", line)
		}
		var card map[string]any
		if err := json.Unmarshal([]byte(raw), &card); err != nil {
			t.Fatal(err)
		}
		cards = append(cards, card)
	}
	return cards
}

func TestSeatsCardEncodesLayout(t *testing.T) {
	cars := buildCars(testCar())
	l := leg{Train: "16595", Tier: "InterRegio", From: "A", To: "B", Departs: "2026-10-01 17:30"}
	c := seatsCardOf(l, cars, []candidate{{Rank: 1, Score: 90, Seats: []string{"2/11", "2/12"}, Car: "2"}}, &rules{Class: 2})
	if c.Rank != "IR" || c.Departs != "2026-10-01T17:30" || len(c.Cars) != 1 || len(c.Cars[0].Seats) != 8 {
		t.Fatalf("card = %+v", c)
	}
	byNumber := map[string][]any{}
	for _, s := range c.Cars[0].Seats {
		byNumber[s[0].(string)] = s
	}
	// 11: row 1, window + table, faces the car back, free. 17 is taken.
	if s := byNumber["11"]; s[1] != 1 || s[2] != 1 || s[3] != seatFree|seatWindow|seatTable {
		t.Errorf("seat 11 = %v", s)
	}
	if s := byNumber["12"]; s[3] != seatFree|seatWindow|seatTable|seatFacesFront {
		t.Errorf("seat 12 = %v", s)
	}
	if s := byNumber["17"]; s[3].(int)&seatFree != 0 {
		t.Errorf("taken seat 17 marked free: %v", s)
	}
	if len(c.Candidates) != 1 || c.Candidates[0].Seats[1] != "2/12" {
		t.Errorf("candidates = %+v", c.Candidates)
	}
}

func TestJourneysCardDuration(t *testing.T) {
	its := []itinerary{{
		Departs: "2026-10-01 23:10", Arrives: "2026-10-02 01:05", FullFare: 41.5,
		Legs: []leg{{Train: "16595", Tier: "InterRegio", From: "A", To: "B", Departs: "2026-10-01 23:10", Arrives: "2026-10-02 01:05", SeatMap: true}},
	}}
	j := journeysCardOf("A", "B", "2026-10-01", its).Journeys[0]
	if j.DurationMin != 115 || j.Arr != "2026-10-02T01:05" || *j.PriceLei != 41.5 || !j.Legs[0].Seats {
		t.Errorf("journey = %+v", j)
	}
}

func TestOrderTicketCardHasNoPaymentSecrets(t *testing.T) {
	defer restoreGuard(allowedEffect, dryRun)
	allowedEffect, dryRun = effectRead, false
	setupFakeOperator(t)
	out := captureWidgets(t)
	if err := cmdCartOrder(opts{}); err != nil {
		t.Fatal(err)
	}
	cards := widgetCards(t, out.String())
	if len(cards) != 1 {
		t.Fatalf("got %d cards", len(cards))
	}
	card := cards[0]
	if card["type"] != "train.ticket" || card["stage"] != "held" || card["amount_lei"] != 28.5 || card["hold_until"] == "" {
		t.Errorf("ticket = %v", card)
	}
	c, _ := loadCart()
	token, _ := confirmToken(c.OrderID, c.Amount)
	if strings.Contains(out.String(), token) || strings.Contains(out.String(), "confirm") || strings.Contains(out.String(), "pay") {
		t.Errorf("ticket card leaks payment details: %s", out.String())
	}
}

func TestStageOf(t *testing.T) {
	for status, want := range map[string]string{
		"needs seats": "draft", "ready to order": "draft", "ordered (unpaid)": "held",
		"ordered, seats released": "released", "payment page ready": "paying", "paid": "paid",
	} {
		if got := stageOf(status); got != want {
			t.Errorf("stageOf(%q) = %q, want %q", status, got, want)
		}
	}
}

func TestAPIBaseOnlyOnThisComputer(t *testing.T) {
	for base, want := range map[string]string{
		"http://127.0.0.1:8080/api/":   "http://127.0.0.1:8080/api",
		"http://localhost:1/api":       "http://localhost:1/api",
		"http://[::1]:1/api":           "http://[::1]:1/api",
		"https://evil.example/api":     defaultAPIBase,
		"https://127.0.0.1.nip.io/api": defaultAPIBase,
	} {
		t.Setenv("IRC_API_BASE", base)
		if got := apiBase(); got != want {
			t.Errorf("IRC_API_BASE=%s: apiBase() = %s, want %s", base, got, want)
		}
	}
}
