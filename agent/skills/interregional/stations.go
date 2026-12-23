package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

type station struct {
	ID   int    `json:"id"`
	Name string `json:"name"` // as the API spells it, e.g. "Bucuresti Nord Gr.A"
}

// stations returns the operator's station list, cached for a day.
func stations() ([]station, error) {
	path := filepath.Join(stateDir(), "stations.json")
	if st, err := os.Stat(path); err == nil && time.Since(st.ModTime()) < 24*time.Hour {
		var cached []station
		if raw, err := os.ReadFile(path); err == nil && json.Unmarshal(raw, &cached) == nil && len(cached) > 0 {
			return cached, nil
		}
	}
	list, err := fetchStations()
	if err != nil {
		return nil, err
	}
	out := make([]station, 0, len(list))
	for _, s := range list {
		out = append(out, station{s.ID, strings.TrimSpace(s.Name)})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	if raw, err := json.Marshal(out); err == nil {
		_ = os.MkdirAll(filepath.Dir(path), 0o700)
		_ = os.WriteFile(path, raw, 0o644)
	}
	return out, nil
}

var foldReplacer = strings.NewReplacer(
	"ă", "a", "â", "a", "î", "i", "ș", "s", "ş", "s", "ț", "t", "ţ", "t",
	"Ă", "a", "Â", "a", "Î", "i", "Ș", "s", "Ş", "s", "Ț", "t", "Ţ", "t",
)

// fold lowercases, strips Romanian diacritics and turns punctuation into
// single spaces: "Bucuresti Nord Gr.A" → "bucuresti nord gr a".
func fold(s string) string {
	s = strings.ToLower(foldReplacer.Replace(s))
	var b strings.Builder
	space := false
	for _, r := range s {
		if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' {
			b.WriteRune(r)
			space = false
		} else if !space && b.Len() > 0 {
			b.WriteByte(' ')
			space = true
		}
	}
	return strings.TrimSpace(b.String())
}

// matchStations returns the stations matching query, best first: exact
// (folded) name, then names starting with the query, then names where every
// query word is a prefix of some word.
func matchStations(all []station, query string) []station {
	q := fold(query)
	if q == "" {
		return all
	}
	qw := strings.Fields(q)
	var exact, prefix, words []station
	for _, s := range all {
		n := fold(s.Name)
		switch {
		case n == q:
			exact = append(exact, s)
		case strings.HasPrefix(n, q+" "):
			prefix = append(prefix, s)
		case allWordsPrefix(qw, strings.Fields(n)):
			words = append(words, s)
		}
	}
	return append(append(exact, prefix...), words...)
}

func allWordsPrefix(query, name []string) bool {
	for _, q := range query {
		found := false
		for _, n := range name {
			if strings.HasPrefix(n, q) {
				found = true
				break
			}
		}
		if !found {
			return false
		}
	}
	return true
}

// resolveStation maps user input to exactly one station, or fails listing
// the candidates so the caller can ask or retry with a precise name.
func resolveStation(query string) (station, error) {
	all, err := stations()
	if err != nil {
		return station{}, err
	}
	m := matchStations(all, query)
	switch {
	case len(m) == 0:
		return station{}, fail(exitNoData, "no Interregional station matches %q (try `irc stations <part of name>`)", query)
	case len(m) == 1 || fold(m[0].Name) == fold(query):
		return m[0], nil
	case len(m) > 1 && strings.HasPrefix(fold(m[0].Name), fold(query)+" ") &&
		!strings.HasPrefix(fold(m[1].Name), fold(query)+" "):
		return m[0], nil // one name extends the query, the rest only share words
	}
	names := make([]string, 0, 8)
	for i, s := range m {
		if i == 8 {
			names = append(names, "…")
			break
		}
		names = append(names, s.Name)
	}
	return station{}, fail(exitNoData, "%q is ambiguous: %s", query, strings.Join(names, " | "))
}
