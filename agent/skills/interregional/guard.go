package main

// The guard sits under every HTTP request the CLI makes. It classifies each
// API call by its side effect and refuses anything above the level the
// running command has explicitly unlocked, so a read command can never
// create an order and nothing but `cart pay` can ever start a payment.

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
)

// effect is the side effect an API request has on the server.
type effect int

const (
	effectRead    effect = iota // GETs and the read-only POSTs below
	effectWrite                 // creates or changes server state: orders, seat holds, profile
	effectPayment               // starts a card payment
)

func (e effect) String() string {
	switch e {
	case effectRead:
		return "read"
	case effectWrite:
		return "write"
	default:
		return "payment"
	}
}

// POSTs that only query data. Everything else that is not a GET is a write.
var readOnlyPOSTs = map[string]bool{
	"/trains/getseatsavailability":         true,
	"/prices/getavailableextraticketprice": true,
}

// GETs that change server state despite the method.
var mutatingGETs = map[string]bool{
	"/orders/recalculateorder": true,
}

// classify returns the side effect of a request to apiPath (the part after
// ".../api", e.g. "/Orders/AddOrder").
func classify(method, apiPath string) effect {
	p := strings.ToLower(strings.TrimRight(apiPath, "/"))
	switch {
	case strings.HasPrefix(p, "/payment"):
		return effectPayment
	case method == http.MethodGet || method == http.MethodHead:
		if mutatingGETs[p] {
			return effectWrite
		}
		return effectRead
	case method == http.MethodPost && readOnlyPOSTs[p]:
		return effectRead
	default:
		return effectWrite
	}
}

// Process-wide guard state. The CLI runs one command per process, so a
// command raises allowedEffect right before the calls it is entitled to.
var (
	allowedEffect = effectRead
	dryRun        bool         // --dry-run / IRC_DRY_RUN=1: never send writes
	dryRunLog     []plannedReq // writes that would have been sent
)

// plannedReq is a write captured instead of sent in dry-run mode.
type plannedReq struct {
	Effect string `json:"effect"`
	Method string `json:"method"`
	Path   string `json:"path"`
	Body   any    `json:"body,omitempty"`
}

var errDryRun = errors.New("dry run: request not sent")

type blockedError struct {
	eff    effect
	method string
	path   string
}

func (e *blockedError) Error() string {
	return fmt.Sprintf("guard: blocked %s %s (%s) — this command may only make %s requests",
		e.method, e.path, e.eff, allowedEffect)
}

type guardTransport struct{ base http.RoundTripper }

func (g guardTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	host := req.URL.Host
	switch {
	case req.Method == http.MethodGet && req.URL.Scheme == "https" && host == "interregional.ro" &&
		req.URL.User == nil && req.URL.RawQuery == "" && req.URL.RawPath == "" &&
		(req.URL.Path == "/" || bundlePath.MatchString(req.URL.Path)):
		// Public site configuration. No account data goes to this host.
		if len(req.Header) != 0 || req.Body != nil {
			return nil, errors.New("unexpected public website request data")
		}
	case host == authHost:
		// Login traffic (Azure B2C): no effect on orders or payments.
	case host == apiHost():
		path := strings.TrimPrefix(req.URL.Path, apiPathPrefix())
		eff := classify(req.Method, path)
		if eff > allowedEffect {
			return nil, &blockedError{eff, req.Method, path}
		}
		if dryRun && eff > effectRead {
			var body any
			if req.Body != nil {
				raw, _ := io.ReadAll(req.Body)
				req.Body.Close()
				body = decodeLoose(raw)
			}
			dryRunLog = append(dryRunLog, plannedReq{eff.String(), req.Method, path, body})
			return nil, errDryRun
		}
	default:
		return nil, fmt.Errorf("guard: refusing request to unexpected host %q", host)
	}
	return g.base.RoundTrip(req)
}

// decodeLoose returns raw as a JSON value when it parses, else as a string.
func decodeLoose(raw []byte) any {
	if len(bytes.TrimSpace(raw)) == 0 {
		return nil
	}
	var v any
	if err := jsonUnmarshal(raw, &v); err == nil {
		return v
	}
	return string(raw)
}
