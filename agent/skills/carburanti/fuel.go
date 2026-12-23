package main

import (
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// Fuel categories of Monitorul Prețurilor (GetGasProductsFromCatalog). The API
// filters on one category per call; everything finer (octane, brand) is
// filtered here, over the cached data.
const (
	catPetrol        = "11"
	catPetrolPremium = "12"
	catDiesel        = "21"
	catDieselPremium = "22"
	catLPG           = "31"
)

var categoryLabels = map[string]string{
	catPetrol:        "Benzină standard",
	catPetrolPremium: "Benzină premium",
	catDiesel:        "Motorină standard",
	catDieselPremium: "Motorină premium",
	catLPG:           "GPL",
}

// fuel is what the user asked for: a category plus, for petrol, a minimum
// octane read from the product names ("EfixS Benzina 98", "ECTO 100").
type fuel struct {
	Category  string `json:"category"`
	Label     string `json:"label"`
	MinOctane int    `json:"minOctane,omitempty"`
}

var (
	numberRe  = regexp.MustCompile(`\d+`)
	premiumRe = regexp.MustCompile(`\b(premium|extra|super|plus|ecto|maxx\w*|efixs|evo\s*d\s*plus|nano\s*super|g-?drive|racing)\b|\+`)
)

// parseFuel reads the user's words: "diesel", "motorină premium", "95",
// "benzină 98", "100+", "gpl". Empty means standard petrol.
func parseFuel(s string) (fuel, error) {
	k := normalize(s)
	words := strings.FieldsFunc(k, func(r rune) bool { return !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9') })
	has := func(options ...string) bool {
		for _, w := range words {
			if slices.Contains(options, w) {
				return true
			}
		}
		return false
	}
	premium := premiumRe.MatchString(k)
	octane := 0
	for _, m := range numberRe.FindAllString(k, -1) {
		if n, _ := strconv.Atoi(m); n >= 90 && n <= 110 {
			octane = n
		}
	}
	var f fuel
	switch {
	case has("gpl", "lpg", "autogas", "gaz"):
		f.Category = catLPG
	case has("electric", "electrica", "incarcare", "ev"):
		return f, fmt.Errorf("încărcarea electrică nu e acoperită; pentru EV folosește altă sursă")
	case has("motorina", "diesel", "dizel", "motorin"):
		f.Category = catDiesel
		if premium {
			f.Category = catDieselPremium
		}
	case k == "" || has("benzina", "gas", "petrol", "gasoline", "normal", "normala", "standard") || octane > 0 || premium:
		f.Category = catPetrol
		if premium || octane >= 98 {
			f.Category = catPetrolPremium
			if octane >= 98 {
				f.MinOctane = octane
			}
		}
	default:
		return f, fmt.Errorf("carburant necunoscut %q: benzină (95), benzină premium (98, 99, 100+), motorină, motorină premium sau GPL", s)
	}
	f.Label = categoryLabels[f.Category]
	if f.MinOctane > 0 {
		f.Label += " " + strconv.Itoa(f.MinOctane) + "+"
	}
	return f, nil
}

var octaneRe = regexp.MustCompile(`\b(9[5-9]|10[0-9])\b`)

// octane reads the octane from a petrol product name, 0 when it has none.
func octane(product string) int {
	m := octaneRe.FindString(product)
	n, _ := strconv.Atoi(m)
	return n
}

// matches reports whether a product in the fuel's category passes its octane floor.
func (f fuel) matches(product string) bool {
	return f.MinOctane == 0 || octane(product) >= f.MinOctane
}

var diacritics = strings.NewReplacer(
	"ă", "a", "â", "a", "î", "i", "ș", "s", "ş", "s", "ț", "t", "ţ", "t",
	"Ă", "A", "Â", "A", "Î", "I", "Ș", "S", "Ş", "S", "Ț", "T", "Ţ", "T",
)

// normalize folds text for matching: no diacritics, lower case.
func normalize(s string) string {
	return strings.TrimSpace(strings.ToLower(diacritics.Replace(s)))
}
