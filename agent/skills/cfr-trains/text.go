package main

import (
	"regexp"
	"strconv"
	"strings"
	"sync"
	"unicode/utf8"
)

// HTML scraping helpers. The site's markup is regular enough that targeted
// regexes and substring slicing are sturdier than a full HTML parser here.

var numericEntity = regexp.MustCompile(`&#([xX][0-9a-fA-F]{1,6}|[0-9]{1,6});`)

var namedEntities = strings.NewReplacer(
	"&amp;", "&", "&quot;", `"`, "&lt;", "<", "&gt;", ">", "&#39;", "'", "&nbsp;", " ",
)

// decodeEnt decodes numeric HTML entities (&#x103; / &#259;) and common
// named ones.
func decodeEnt(s string) string {
	s = numericEntity.ReplaceAllStringFunc(s, func(m string) string {
		digits, base := m[2:len(m)-1], 10
		if digits[0] == 'x' || digits[0] == 'X' {
			digits, base = digits[1:], 16
		}
		cp, err := strconv.ParseInt(digits, base, 32)
		if err != nil || cp <= 0 || cp >= 0x110000 {
			return m
		}
		return string(rune(cp))
	})
	return namedEntities.Replace(s)
}

var (
	tagRe        = regexp.MustCompile(`<[^>]*>`)
	whitespaceRe = regexp.MustCompile(`\s+`)
)

// clean turns an HTML snippet into single-spaced plain text.
func clean(s string) string {
	s = tagRe.ReplaceAllString(decodeEnt(s), " ")
	return strings.TrimSpace(whitespaceRe.ReplaceAllString(s, " "))
}

// squash collapses whitespace runs and decodes entities (no tag stripping).
func squash(s string) string {
	return decodeEnt(strings.TrimSpace(whitespaceRe.ReplaceAllString(s, " ")))
}

// truncRunes cuts s to at most n runes.
func truncRunes(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n])
}

// sliceFrom returns s[start:] cut at the earliest of markers.
func sliceFrom(s string, start int, markers ...string) string {
	end := len(s)
	for _, m := range markers {
		if i := strings.Index(s[start:], m); i >= 0 && start+i < end {
			end = start + i
		}
	}
	return s[start:end]
}

// allBetween returns every substring between startMark and the next endMark
// (or the end of s for an unterminated last one).
func allBetween(s, startMark, endMark string) []string {
	var out []string
	for {
		a := strings.Index(s, startMark)
		if a < 0 {
			return out
		}
		s = s[a+len(startMark):]
		b := strings.Index(s, endMark)
		if b < 0 {
			return append(out, s)
		}
		out = append(out, s[:b])
		s = s[b+len(endMark):]
	}
}

var (
	regexCache sync.Map // pattern → *regexp.Regexp
)

// rx compiles pattern once and caches it.
func rx(pattern string) *regexp.Regexp {
	if r, ok := regexCache.Load(pattern); ok {
		return r.(*regexp.Regexp)
	}
	r := regexp.MustCompile(pattern)
	regexCache.Store(pattern, r)
	return r
}

// captures returns the capture groups of every match of pattern in s.
func captures(s, pattern string) [][]string {
	var out [][]string
	for _, m := range rx(pattern).FindAllStringSubmatch(s, -1) {
		out = append(out, m[1:])
	}
	return out
}

// firstCap returns the first capture group of the first match, or "".
func firstCap(s, pattern string) string {
	if m := rx(pattern).FindStringSubmatch(s); len(m) > 1 {
		return m[1]
	}
	return ""
}

// matchStarts returns the start offset of every match of pattern in s.
func matchStarts(s, pattern string) []int {
	var out []int
	for _, loc := range rx(pattern).FindAllStringIndex(s, -1) {
		out = append(out, loc[0])
	}
	return out
}

// hiddenField returns the value of an <input> by name, in either attribute order.
func hiddenField(html, name string) string {
	q := regexp.QuoteMeta(name)
	if v := firstCap(html, `value="([^"]*)"\s+name="`+q+`"`); v != "" {
		return decodeEnt(v)
	}
	return decodeEnt(firstCap(html, `name="`+q+`"[^>]*value="([^"]*)"`))
}

// attrValueAfter returns attr="…" occurring within window bytes after anchor.
func attrValueAfter(s, anchor, attr string, window int) string {
	i := strings.Index(s, anchor)
	if i < 0 {
		return ""
	}
	return decodeEnt(firstCap(s[i:min(len(s), i+window)], regexp.QuoteMeta(attr)+`="([^"]*)"`))
}

var diacritics = strings.NewReplacer(
	"ă", "a", "â", "a", "î", "i", "ș", "s", "ş", "s", "ț", "t", "ţ", "t",
	"Ă", "A", "Â", "A", "Î", "I", "Ș", "S", "Ş", "S", "Ț", "T", "Ţ", "T",
)

var (
	nonAlnumRe = regexp.MustCompile(`[^a-z0-9]+`)
	nonSlugRe  = regexp.MustCompile(`[^A-Za-z0-9-]+`)
	dashesRe   = regexp.MustCompile(`-{2,}`)
)

// normKey folds a name for loose matching: no diacritics, case or punctuation.
func normKey(s string) string {
	return nonAlnumRe.ReplaceAllString(strings.ToLower(diacritics.Replace(s)), "")
}

// slugify turns a station name into the site's URL slug ("Brașov" → "Brasov",
// "București Nord" → "Bucuresti-Nord").
func slugify(name string) string {
	s := nonSlugRe.ReplaceAllString(diacritics.Replace(name), "-")
	return strings.Trim(dashesRe.ReplaceAllString(s, "-"), "-")
}
