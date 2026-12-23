// search — Brave Web Search CLI.
//
// Usage: search <query> [options]
//
// Options:
//
//	--count N          Number of results (1-20, default 10)
//	--offset N         Pagination offset (default 0)
//	--freshness F      Filter: pd (24h), pw (7d), pm (31d), py (1y), or YYYY-MM-DDtoYYYY-MM-DD
//	--country CC       2-letter country code
//	--lang LANG        Search language (ISO 639-1, e.g. en, de)
//	--safesearch S     off, moderate (default), strict
//	--extra-snippets   Include extra snippets per result
//	--raw              Output raw JSON instead of formatted text
package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

var apiURL = "https://api.search.brave.com/res/v1/web/search"

type opts struct {
	count         int
	offset        int
	freshness     string
	country       string
	lang          string
	safesearch    string
	extraSnippets bool
	raw           bool
	query         string
}

func parseArgs(args []string) (opts, error) {
	o := opts{count: 10, safesearch: "moderate"}
	strs := map[string]*string{
		"--freshness":  &o.freshness,
		"--country":    &o.country,
		"--lang":       &o.lang,
		"--safesearch": &o.safesearch,
	}
	ints := map[string]*int{"--count": &o.count, "--offset": &o.offset}

	var query []string
	for i := 0; i < len(args); i++ {
		a := args[i]
		s, isStr := strs[a]
		n, isInt := ints[a]
		switch {
		case isStr || isInt:
			i++
			if i >= len(args) {
				return o, fmt.Errorf("Missing value for %s", a)
			}
			if isStr {
				*s = args[i]
			} else if v, err := strconv.Atoi(args[i]); err == nil {
				*n = v
			} else {
				return o, fmt.Errorf("Invalid value for %s: %s", a, args[i])
			}
		case a == "--extra-snippets":
			o.extraSnippets = true
		case a == "--raw":
			o.raw = true
		case strings.HasPrefix(a, "-"):
			return o, fmt.Errorf("Unknown option: %s", a)
		default:
			query = append(query, a)
		}
	}
	o.query = strings.Join(query, " ")
	return o, nil
}

func buildURL(o opts) string {
	q := url.Values{
		"q":          {o.query},
		"count":      {strconv.Itoa(o.count)},
		"offset":     {strconv.Itoa(o.offset)},
		"safesearch": {o.safesearch},
	}
	for key, v := range map[string]string{"freshness": o.freshness, "country": o.country, "search_lang": o.lang} {
		if v != "" {
			q.Set(key, v)
		}
	}
	if o.extraSnippets {
		q.Set("extra_snippets", "true")
	}
	return apiURL + "?" + q.Encode()
}

func fetch(o opts, key string) ([]byte, error) {
	req, err := http.NewRequest(http.MethodGet, buildURL(o), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-Subscription-Token", key)
	resp, err := (&http.Client{Timeout: 30 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}).Do(req)
	if err != nil {
		return nil, errors.New("Network error contacting Brave Search. Try again later.")
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, errors.New("Network error contacting Brave Search. Try again later.")
	}
	switch resp.StatusCode {
	case http.StatusTooManyRequests:
		return nil, errors.New("Brave Search rate limit (HTTP 429). Wait before retrying.")
	case http.StatusUnauthorized, http.StatusForbidden:
		return nil, fmt.Errorf("API key rejected (HTTP %d). Check Brave Search in Settings → General → Skill accounts.", resp.StatusCode)
	}
	if resp.StatusCode/100 != 2 {
		return nil, fmt.Errorf("Request failed: HTTP %d", resp.StatusCode)
	}
	return body, nil
}

type searchResponse struct {
	Query struct {
		Original             *string `json:"original"`
		Altered              *string `json:"altered"`
		MoreResultsAvailable bool    `json:"more_results_available"`
	} `json:"query"`
	Web *struct {
		Results []struct {
			Title         string   `json:"title"`
			URL           string   `json:"url"`
			Description   *string  `json:"description"`
			ExtraSnippets []string `json:"extra_snippets"`
		} `json:"results"`
	} `json:"web"`
}

func printResults(w io.Writer, body []byte) error {
	var d searchResponse
	if err := json.Unmarshal(body, &d); err != nil {
		return errors.New("Unexpected Brave Search response.")
	}
	q := d.Query
	original, altered := "", ""
	if q.Original != nil {
		original = *q.Original
	}
	if q.Altered != nil {
		altered = *q.Altered
	}
	shown := original
	if q.Original == nil {
		shown = altered
		if q.Altered == nil {
			shown = "N/A"
		}
	}
	fmt.Fprintln(w, "Query:", shown)
	if altered != "" {
		fmt.Fprintf(w, "  (altered from: %s)\n", original)
	}

	if d.Web == nil || d.Web.Results == nil {
		fmt.Fprint(w, "\nNo web results found.\n")
	} else {
		for i, r := range d.Web.Results {
			desc := "No description"
			if r.Description != nil {
				desc = *r.Description
			}
			fmt.Fprintf(w, "\n[%d] %s\n    %s\n    %s\n", i+1, r.Title, r.URL, desc)
			for _, s := range r.ExtraSnippets {
				fmt.Fprintln(w, "    >", s)
			}
		}
	}
	if q.MoreResultsAvailable {
		n := 0
		if d.Web != nil {
			n = len(d.Web.Results)
		}
		fmt.Fprintf(w, "\n--- More results available (use --offset %d) ---\n", n)
	}
	return nil
}

func printRaw(w io.Writer, body []byte) {
	var b bytes.Buffer
	if json.Indent(&b, body, "", "  ") != nil {
		w.Write(body)
		fmt.Fprintln(w)
		return
	}
	b.WriteByte('\n')
	b.WriteTo(w)
}

func run(args []string, w io.Writer, key string) error {
	o, err := parseArgs(args)
	if err != nil {
		return err
	}
	if o.query == "" {
		return errUsage
	}
	if key == "" {
		return errors.New("Set Brave Search in Settings → General → Skill accounts")
	}
	body, err := fetch(o, key)
	if err != nil {
		return err
	}
	if o.raw {
		printRaw(w, body)
		return nil
	}
	return printResults(w, body)
}

var errUsage = errors.New("Usage: search <query> [options]")

func main() {
	var account struct{ Password string }
	_ = json.NewDecoder(os.Stdin).Decode(&account)
	if err := run(os.Args[1:], os.Stdout, account.Password); err != nil {
		_ = json.NewEncoder(os.Stdout).Encode(map[string]any{"error": err.Error(), "exit_code": 1})
		os.Exit(1)
	}
}
