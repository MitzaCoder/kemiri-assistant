package main

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const sampleResponse = `{
  "query": {"original": "go lang", "altered": "golang", "more_results_available": true},
  "web": {"results": [
    {"title": "The Go Programming Language", "url": "https://go.dev/", "description": "Go is an open source language.",
     "extra_snippets": ["Build simple, secure, scalable systems."]},
    {"title": "No desc", "url": "https://example.com/"}
  ]}
}`

const sampleOutput = `Query: go lang
  (altered from: go lang)

[1] The Go Programming Language
    https://go.dev/
    Go is an open source language.
    > Build simple, secure, scalable systems.

[2] No desc
    https://example.com/
    No description

--- More results available (use --offset 2) ---
`

func TestPrintResults(t *testing.T) {
	var out bytes.Buffer
	if err := printResults(&out, []byte(sampleResponse)); err != nil {
		t.Fatal(err)
	}
	if out.String() != sampleOutput {
		t.Errorf("got:\n%s\nwant:\n%s", out.String(), sampleOutput)
	}

	out.Reset()
	if err := printResults(&out, []byte(`{"query": {"altered": "x"}}`)); err != nil {
		t.Fatal(err)
	}
	if want := "Query: x\n  (altered from: )\n\nNo web results found.\n"; out.String() != want {
		t.Errorf("no results: got %q, want %q", out.String(), want)
	}
}

func TestParseArgs(t *testing.T) {
	o, err := parseArgs([]string{"rust", "--count", "3", "vs", "go", "--lang", "en", "--extra-snippets"})
	if err != nil || o.query != "rust vs go" || o.count != 3 || o.lang != "en" || !o.extraSnippets || o.safesearch != "moderate" {
		t.Errorf("parseArgs = %+v, %v", o, err)
	}
	for _, bad := range [][]string{{"q", "--count"}, {"q", "--count", "x"}, {"q", "--nope"}} {
		if _, err := parseArgs(bad); err == nil {
			t.Errorf("parseArgs(%q) accepted", bad)
		}
	}
}

func TestRunAgainstFakeServer(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		switch {
		case r.Header.Get("X-Subscription-Token") != "test-key":
			http.Error(w, `{"error":"bad token"}`, http.StatusUnauthorized)
		case q.Get("q") != "go lang" || q.Get("count") != "2" || q.Get("search_lang") != "en" || q.Get("freshness") != "":
			http.Error(w, "bad query: "+r.URL.RawQuery, http.StatusBadRequest)
		default:
			w.Write([]byte(sampleResponse))
		}
	}))
	defer srv.Close()
	apiURL = srv.URL

	var out bytes.Buffer
	if err := run([]string{"go", "lang", "--count", "2", "--lang", "en"}, &out, "test-key"); err != nil {
		t.Fatal(err)
	}
	if out.String() != sampleOutput {
		t.Errorf("formatted output:\n%s", out.String())
	}

	out.Reset()
	if err := run([]string{"go", "lang", "--count", "2", "--lang", "en", "--raw"}, &out, "test-key"); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(out.String(), "{\n  \"query\"") {
		t.Errorf("raw output not pretty-printed JSON:\n%s", out.String())
	}

	err := run([]string{"go", "lang"}, &out, "wrong")
	if err == nil || !strings.Contains(err.Error(), "401") || strings.Contains(err.Error(), "bad token") {
		t.Errorf("expected HTTP 401 without body, got %v", err)
	}
}
