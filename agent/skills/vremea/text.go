package main

import (
	"html"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Romanian text helpers: diacritics, name matching, weekdays, WMO codes, emoji.

var diacritics = strings.NewReplacer(
	"ă", "a", "â", "a", "î", "i", "ș", "s", "ş", "s", "ț", "t", "ţ", "t",
	"Ă", "A", "Â", "A", "Î", "I", "Ș", "S", "Ş", "S", "Ț", "T", "Ţ", "T",
)

var punctuation = strings.NewReplacer(
	" ", "", "-", "", "_", "", ".", "", ",", "", "(", "", ")", "", "'", "", "`", "", "/", "",
)

func stripDiacritics(s string) string { return diacritics.Replace(s) }

// normalize folds a place name for matching: no diacritics, case or punctuation.
func normalize(s string) string {
	return punctuation.Replace(strings.ToLower(stripDiacritics(s)))
}

type match struct {
	exact      string
	candidates []string // set when several names matched equally well
}

// matchName picks the best candidate for target, preferring exact matches,
// then prefixes, then substrings. Ties resolve to the alphabetically first.
func matchName(target string, candidates []string) match {
	t := normalize(target)
	if t == "" {
		return match{}
	}
	var exact, prefix, contains []string
	for _, c := range candidates {
		switch nc := normalize(c); {
		case nc == t:
			exact = append(exact, c)
		case strings.HasPrefix(nc, t):
			prefix = append(prefix, c)
		case strings.Contains(nc, t):
			contains = append(contains, c)
		}
	}
	for _, tier := range [][]string{exact, prefix, contains} {
		switch len(tier) {
		case 0:
			continue
		case 1:
			return match{exact: tier[0]}
		default:
			slices.Sort(tier)
			return match{exact: tier[0], candidates: tier}
		}
	}
	return match{}
}

var roWeekdays = [...]string{"duminică", "luni", "marți", "miercuri", "joi", "vineri", "sâmbătă"}

func roWeekday(date string) string {
	t, err := time.Parse(time.DateOnly, date)
	if err != nil {
		return ""
	}
	return roWeekdays[t.Weekday()]
}

// fmtDate turns "2026-09-24" into "24/09".
func fmtDate(date string) string {
	if p := strings.Split(date, "-"); len(p) == 3 {
		return p[2] + "/" + p[1]
	}
	return date
}

func isoDate(iso string) string {
	if len(iso) >= 10 {
		return iso[:10]
	}
	return iso
}

func isoHM(iso string) string {
	if len(iso) >= 16 {
		return iso[11:16]
	}
	return ""
}

// fmtFloat prints whole numbers without decimals and everything else with one.
func fmtFloat(v float64) string {
	if v == math.Trunc(v) && math.Abs(v) < 1e9 {
		return strconv.Itoa(int(v))
	}
	return strconv.FormatFloat(v, 'f', 1, 64)
}

func fmtNum(v *float64) string {
	if v == nil {
		return "?"
	}
	return fmtFloat(*v)
}

func wmo(code int) string {
	switch code {
	case 0:
		return "☀️ Cer senin"
	case 1:
		return "🌤️ În general senin"
	case 2:
		return "⛅ Parțial noros"
	case 3:
		return "☁️ Acoperit"
	case 45, 48:
		return "🌫️ Ceață"
	case 51, 53, 55:
		return "🌦️ Burniță"
	case 56, 57:
		return "🌧️ Burniță înghețată"
	case 61, 63, 65:
		return "🌧️ Ploaie"
	case 66, 67:
		return "🌧️ Ploaie înghețată"
	case 71, 73, 75:
		return "🌨️ Ninsoare"
	case 77:
		return "🌨️ Zăpadă măruntă"
	case 80, 81, 82:
		return "🌦️ Averse"
	case 85, 86:
		return "🌨️ Averse de zăpadă"
	case 95:
		return "⛈️ Furtună"
	case 96, 99:
		return "⛈️ Furtună cu grindină"
	}
	return "❓ Cod " + strconv.Itoa(code)
}

// descEmoji picks an emoji for an ANM free-text weather description.
func descEmoji(s string) string {
	t := stripDiacritics(strings.ToLower(s))
	has := func(words ...string) bool {
		return slices.ContainsFunc(words, func(w string) bool { return strings.Contains(t, w) })
	}
	switch {
	case has("furtuna", "grindina"):
		return "⛈️"
	case has("ninsoare", "zapada"):
		return "🌨️"
	case has("ploaie", "burnita", "averse"):
		return "🌧️"
	case has("ceata"):
		return "🌫️"
	case has("noros", "norii"):
		return "☁️"
	case has("senin"):
		return "☀️"
	case has("vant"):
		return "💨"
	}
	return ""
}

// levelIcon maps an ANM color name (galben/portocaliu/roșu) to its icon.
func levelIcon(color string) string {
	c := normalize(color)
	switch {
	case strings.Contains(c, "rosu"):
		return "🔴"
	case strings.Contains(c, "portocaliu"):
		return "🟠"
	case strings.Contains(c, "galben"):
		return "🟡"
	}
	return "⚠️"
}

var (
	htmlBreak   = regexp.MustCompile(`(?i)<br\s*/?>`)
	htmlTag     = regexp.MustCompile(`<[^>]*>`)
	spaces      = regexp.MustCompile(`[ \t\x{a0}]+`)
	alertLabels = regexp.MustCompile(`(?i)(interval(?:ul)? de valabilitate|fenomene vizate|zon[eaă] afectat[eaă])\s*:`)
)

// htmlToText flattens an HTML fragment to plain text, one line per <br>.
func htmlToText(s string) string {
	s = htmlTag.ReplaceAllString(htmlBreak.ReplaceAllString(s, "\n"), "")
	lines := strings.Split(html.UnescapeString(s), "\n")
	for i, l := range lines {
		lines[i] = strings.TrimSpace(spaces.ReplaceAllString(l, " "))
	}
	return strings.TrimSpace(strings.Join(lines, "\n"))
}

// alertDetails are the fields of a warning, taken from the attributes or,
// when those only say "conform textului" (as in the text), from the message.
type alertDetails struct {
	Phenomena, Zone, Interval string
	Body                      []string // message paragraphs after the header
}

func (a anmAlert) details() alertDetails {
	var parsed alertDetails
	for _, p := range strings.Split(a.Attrs.Message, "</p>") {
		text := htmlToText(p)
		if text == "" {
			continue
		}
		flat := strings.ReplaceAll(text, "\n", " ")
		labels := alertLabels.FindAllStringSubmatchIndex(flat, -1)
		if labels == nil {
			if strings.ToUpper(text) != text { // skip the all-caps title
				parsed.Body = append(parsed.Body, flat)
			}
			continue
		}
		for i, m := range labels {
			end := len(flat)
			if i+1 < len(labels) {
				end = labels[i+1][0]
			}
			value := strings.TrimRight(strings.TrimSpace(flat[m[1]:end]), ";, ")
			switch label := normalize(flat[m[2]:m[3]]); {
			case strings.HasPrefix(label, "interval"):
				parsed.Interval = value
			case strings.HasPrefix(label, "fenomene"):
				parsed.Phenomena = value
			default:
				parsed.Zone = value
			}
		}
	}
	pick := func(attr, fromText string) string {
		attr = strings.TrimRight(strings.TrimSpace(attr), "; ")
		if attr == "" || strings.HasPrefix(normalize(attr), "conformtextului") {
			if fromText != "" {
				return fromText
			}
		}
		return attr
	}
	return alertDetails{
		Phenomena: pick(a.Attrs.Phenomena, parsed.Phenomena),
		Zone:      pick(a.Attrs.Zone, parsed.Zone),
		Interval:  pick(a.Attrs.Interval, parsed.Interval),
		Body:      parsed.Body,
	}
}
