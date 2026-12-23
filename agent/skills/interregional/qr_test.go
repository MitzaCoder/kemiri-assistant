package main

import (
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestSiteDayCountsAsTheSiteDoes(t *testing.T) {
	for _, c := range []struct {
		date string
		day  int
		yy   int
	}{
		{"2026-01-15T00:00:00", 15, 26},
		{"2026-03-29T00:00:00", 88, 26}, // the last midnight still in winter time
		{"2026-03-30T00:00:00", 88, 26}, // summer time: an hour short, one less
		{"2026-09-29T00:00:00", 271, 26},
		{"2026-09-29T07:30:00", 272, 26}, // not at midnight: whole days
		{"2026-10-26T00:00:00", 299, 26}, // winter time again
		{"2026-12-31T00:00:00", 365, 26},
		{"2028-12-31T00:00:00", 366, 28},
	} {
		date, ok := jsDate(c.date)
		if !ok {
			t.Fatalf("jsDate(%q) failed", c.date)
		}
		if day, yy := siteDay(date); day != c.day || yy != c.yy {
			t.Errorf("siteDay(%s) = %d, %d; want %d, %d", c.date, day, yy, c.day, c.yy)
		}
	}
}

func TestJSDateReadsLikeJavaScript(t *testing.T) {
	local, _ := jsDate("2026-09-29T00:00:00")
	if local.In(bucharest).Hour() != 0 {
		t.Errorf("date-time without an offset should be Bucharest time, got %v", local)
	}
	utc, _ := jsDate("2026-09-29")
	if !utc.Equal(time.Date(2026, 9, 29, 0, 0, 0, 0, time.UTC)) {
		t.Errorf("a date alone should be UTC midnight, got %v", utc)
	}
	zoned, _ := jsDate("2026-09-29T00:00:00Z")
	if !zoned.Equal(utc) {
		t.Errorf("Z should be UTC, got %v", zoned)
	}
	if _, ok := jsDate("soon"); ok {
		t.Error("garbage should not parse")
	}
}

func testTicket() historyTicket {
	var t historyTicket
	if err := json.Unmarshal([]byte(`{"ticketId":1,"tabletId":90001,"ticketTabId":"123456","trainNo":"16595 IR",
		"tripDate":"2026-09-29T00:00:00","className":"2","dSirues":10001,"aSirues":"20002","sellCancelId":null}`), &t); err != nil {
		panic(err)
	}
	return t
}

func TestTicketQRIsTheSitesText(t *testing.T) {
	if got, want := ticketQR(testTicket(), false), "90001T123456#IRC#16595#271#26#10001#20002#1#1#2/"; got != want {
		t.Errorf("ticket code = %q, want %q", got, want)
	}
	extra := testTicket()
	extra.ExtraTicketTabID = "77"
	if got := ticketQR(extra, true); !strings.HasPrefix(got, "90001E77#IRC#16595#") {
		t.Errorf("extra ticket code = %q", got)
	}
	if got, want := reservationQR(historyReservation{TrainNumber: "1831 R", TripDate: "2026-01-15T00:00:00"}), "R#IRC#1831#15#26"; got != want {
		t.Errorf("reservation code = %q, want %q", got, want)
	}
	missing := testTicket()
	missing.TabletID = ""
	if got := ticketQR(missing, false); got != "" {
		t.Errorf("a ticket without its tablet has no code, got %q", got)
	}
}

// ordersServer serves one order in the account's history and its PDF.
func ordersServer(t *testing.T, status, cancel string, pdf []byte) *int {
	t.Helper()
	downloads := 0
	trip := time.Now().Add(48*time.Hour).In(bucharest).Format("2006-01-02") + "T00:00:00"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch strings.TrimPrefix(r.URL.Path, "/api") {
		case "/Orders/GetOrdersByUser":
			w.Write([]byte(`{"orderHistory":[{"orderId":445607,"status":"` + status + `","orderDate":"2026-09-28T20:00:00","totalPrice":39.5,
				"tickets":[{"ticketId":1,"tabletId":90001,"ticketTabId":123456,"trainNo":"16595 IR","departure":"Bucuresti Nord","arrival":"Sinaia",
					"departureTime":"07:30:00","tripDate":"` + trip + `","className":"2","firstName":"Ana","lastName":"Pop","serial":"S1",
					"dSirues":10001,"aSirues":20002,"sellCancelId":` + cancel + `,"reservations":[{"id":5,"price":6.5,"seat":{"number":"82","carNumber":"2"}}]}],
				"extraTickets":[{"tabletId":90001,"extraTicketTabId":55,"trainNo":"16595 IR","tripDate":"` + trip + `","className":"2",
					"dSirues":10001,"aSirues":20002,"description":"Bicicleta","sellCancelId":null}],
				"reservations":[],"travelCards":[]}]}`))
		case "/Orders/DownloadOrder":
			downloads++
			if r.URL.Query().Get("orderId") != "445607" {
				t.Errorf("PDF asked for order %q", r.URL.Query().Get("orderId"))
			}
			w.Write(pdf)
		default:
			t.Errorf("unexpected request %s", r.URL.Path)
			w.WriteHeader(404)
		}
	}))
	t.Cleanup(srv.Close)
	t.Setenv("IRC_API_BASE", srv.URL+"/api")
	t.Setenv("IRC_STATE_DIR", t.TempDir())
	t.Setenv("IRC_CONFIG_DIR", t.TempDir())
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	if err := writePrivateJSON(tokenPath(), tokenCache{AccessToken: "fake", AccessExpires: time.Now().Add(time.Hour)}); err != nil {
		t.Fatal(err)
	}
	return &downloads
}

func ordersCard(t *testing.T) (map[string]any, string) {
	t.Helper()
	out := captureWidgets(t)
	stdout := os.Stdout
	r, w, _ := os.Pipe()
	os.Stdout = w
	err := cmdOrders(opts{})
	w.Close()
	os.Stdout = stdout
	printed, _ := readAll(r)
	if err != nil {
		t.Fatal(err)
	}
	cards := widgetCards(t, out.String())
	if len(cards) != 1 {
		t.Fatalf("got %d cards", len(cards))
	}
	return cards[0], printed
}

func TestPaidOrderCardCarriesCodesAndPDFBytes(t *testing.T) {
	defer restoreGuard(allowedEffect, dryRun)()
	allowedEffect, dryRun = effectRead, false
	downloads := ordersServer(t, "Paid", "null", []byte("%PDF-1.7 made up"))
	card, printed := ordersCard(t)

	passengers := card["passengers"].([]any)
	qr := passengers[0].(map[string]any)["qr"].(string)
	if !strings.HasPrefix(qr, "90001T123456#IRC#16595#") || !strings.HasSuffix(qr, "#10001#20002#1#1#2/") {
		t.Errorf("passenger code = %q", qr)
	}
	extras := card["extras"].([]any)
	if e := extras[0].(map[string]any); e["description"] != "Bicicleta" || !strings.HasPrefix(e["qr"].(string), "90001E55#IRC#") {
		t.Errorf("extras = %v", extras)
	}
	if card["pdf"] != nil || *downloads != 1 || card["pdf_bytes"] != base64.StdEncoding.EncodeToString([]byte("%PDF-1.7 made up")) {
		t.Fatal("expected the paid order PDF as bytes, not a local path")
	}
	// The model reads the output, which carries no codes and no file.
	if strings.Contains(printed, "#IRC#") || strings.Contains(printed, ".pdf") || strings.Contains(printed, "JVBER") {
		t.Errorf("output shows codes or the PDF to the model: %s", printed)
	}

}

func TestUnpaidOrCanceledOrdersShowNoCodes(t *testing.T) {
	defer restoreGuard(allowedEffect, dryRun)()
	allowedEffect, dryRun = effectRead, false
	for _, c := range []struct{ status, cancel string }{{"Created", "null"}, {"Paid", "7"}} {
		downloads := ordersServer(t, c.status, c.cancel, []byte("%PDF-1.7"))
		card, _ := ordersCard(t)
		if qr := card["passengers"].([]any)[0].(map[string]any)["qr"]; qr != nil {
			t.Errorf("%s order with cancel %s has code %v", c.status, c.cancel, qr)
		}
		if card["extras"] != nil || card["pdf"] != nil || *downloads != 0 {
			t.Errorf("%s order: extras %v, pdf %v, downloads %d", c.status, card["extras"], card["pdf"], *downloads)
		}
	}
}

func TestAPageInsteadOfAPDFIsNotKept(t *testing.T) {
	defer restoreGuard(allowedEffect, dryRun)()
	allowedEffect, dryRun = effectRead, false
	ordersServer(t, "Paid", "null", []byte("<html>error</html>"))
	card, _ := ordersCard(t)
	if card["pdf"] != nil || card["pdf_bytes"] != nil {
		t.Errorf("pdf = %v", card["pdf"])
	}
	if entries, _ := os.ReadDir(filepath.Join(os.Getenv("XDG_CACHE_HOME"), "irc", "orders")); len(entries) != 0 {
		t.Errorf("kept %d files", len(entries))
	}
}

func readAll(r io.Reader) (string, error) {
	b, err := io.ReadAll(r)
	return string(b), err
}
