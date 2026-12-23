package main

import (
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"
)

type siteTransport func(*http.Request) (*http.Response, error)

func (f siteTransport) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func fakeSite(t *testing.T, html, bundle string, status int) *int {
	t.Helper()
	t.Setenv("IRC_STATE_DIR", t.TempDir())
	t.Setenv("IRC_API_BASE", "")
	old := httpClient.Transport
	t.Cleanup(func() { httpClient.Transport = old })
	count := 0
	httpClient.Transport = guardTransport{siteTransport(func(req *http.Request) (*http.Response, error) {
		count++
		if req.Method != "GET" || req.URL.Host != "interregional.ro" || req.URL.Scheme != "https" || len(req.Header) != 0 {
			t.Fatal("unexpected site request")
		}
		content := html
		if req.URL.Path == "/main.abcdef12.js" {
			content = bundle
		} else if req.URL.Path != "/" {
			t.Fatal("unexpected path")
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(content)), Header: http.Header{"Location": {"https://other.invalid/"}}}, nil
	})}
	return &count
}

const scriptTag = `<script src="main.abcdef12.js"></script>`

func TestWebsiteKeyCache(t *testing.T) {
	key := strings.Repeat("a", 32)
	requests := fakeSite(t, scriptTag, `{WEB_API_KEY:"`+key+`"}`, 200)
	for _, want := range []int{2, 2, 4, 6} {
		if want == 4 {
			old := time.Now().Add(-25 * time.Hour)
			if err := os.Chtimes(websiteKeyPath(), old, old); err != nil {
				t.Fatal(err)
			}
		}
		if want == 6 {
			if err := os.WriteFile(websiteKeyPath(), []byte(strings.Repeat("!", 32)), 0600); err != nil {
				t.Fatal(err)
			}
		}
		got, err := cachedWebsiteKey()
		if err != nil || got != key || *requests != want {
			t.Fatalf("unexpected result after %d requests: %v", *requests, err)
		}
		if info, err := os.Stat(websiteKeyPath()); err != nil || info.Mode().Perm() != 0600 {
			t.Fatal("not a private file")
		}
	}
}
func TestWebsiteChanges(t *testing.T) {
	field := `{WEB_API_KEY:"` + strings.Repeat("b", 32) + `"}`
	for _, tc := range []struct {
		html, bundle string
		status, want int
	}{
		{scriptTag, field, 302, 1},
		{`<script src="https://other.invalid/main.abcdef12.js">`, field, 200, 1},
		{scriptTag + scriptTag, field, 200, 1},
		{scriptTag, field + field, 200, 2},
		{scriptTag, strings.Replace(field+field, "},{", ",", 1), 200, 2},
		{scriptTag, `{WEB_API_KEY:"not-secret"}`, 200, 2},
		{scriptTag, strings.Replace(field, "b", "!", 1), 200, 2},
	} {
		requests := fakeSite(t, tc.html, tc.bundle, tc.status)
		if _, err := cachedWebsiteKey(); err == nil || *requests != tc.want || strings.Contains(err.Error(), tc.bundle) {
			t.Fatal("failed to reject unexpected website response safely")
		}
	}
}

func TestRejectedWebsiteKeyDoesNotReplay(t *testing.T) {
	key := strings.Repeat("d", 32)
	requests := fakeSite(t, scriptTag, `{WEB_API_KEY:"`+key+`"}`, 200)
	if _, err := cachedWebsiteKey(); err != nil || *requests != 2 {
		t.Fatal("cache not populated")
	}
	calls := 0
	httpClient.Transport = guardTransport{siteTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		if req.Header.Get("Ocp-Apim-Subscription-Key") != key || req.URL.Host != apiHost() {
			t.Fatal("missing key or wrong host")
		}
		return &http.Response{StatusCode: 403, Body: http.NoBody}, nil
	})}
	_, err := send("GET", "/Stations", nil, nil, false, "application/json")
	if err == nil || calls != 1 {
		t.Fatal("expected rejection without retry")
	}
	if _, err := os.Stat(websiteKeyPath()); !os.IsNotExist(err) {
		t.Fatal("rejected key kept")
	}
}
