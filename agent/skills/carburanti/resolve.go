package main

import (
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"
)

const fetchWorkers = 4

// probePoint is where versions are checked when the query's own origin does
// not show every network: central Bucharest has all of them within 2 km.
var probePoint = point{44.4355, 26.1025}

// gathering is one query's walk over the grid: what came from the cache, what
// was fetched, and what could not be had.
type gathering struct {
	cache    *Cache
	now      time.Time
	category string
	region   region
	origin   point // where the user is: its cell is fetched live to check versions

	fromCache int
	fetched   int
	failed    int
	stale     []string // networks whose older prices had to be used
	checked   bool     // versions were confirmed by a live answer
}

type leaf struct {
	cell  cell
	state tileState
}

// gather returns the products of the category in the cells (and their
// children) that touch the region, fetching only what the cache cannot give.
func (g *gathering) gather(cells []cell) []Product {
	if nets := g.unverified(g.expand(cells)); len(nets) > 0 {
		g.checkVersions(nets)
	}

	var todo []cell
	for _, l := range g.expand(cells) {
		if l.state != tileFresh {
			todo = append(todo, l.cell)
		}
	}
	for len(todo) > 0 {
		todo = g.fetchAll(todo)
	}

	var out []Product
	seen := map[string]bool{}
	for _, l := range g.expand(cells) {
		key := tileKey(g.category, l.cell)
		t := g.cache.Tiles[key]
		if t == nil {
			continue
		}
		switch {
		case l.state != tileFresh: // its fetch failed: older data, said so
			g.stale = append(g.stale, g.cache.staleNetworks(key)...)
		case !t.Fetched.Equal(g.now):
			g.fromCache++
		}
		for _, p := range t.Products {
			if k := p.Station + "\x00" + p.Name; !seen[k] {
				seen[k] = true
				out = append(out, p)
			}
		}
	}
	slices.Sort(g.stale)
	g.stale = slices.Compact(g.stale)
	return out
}

// expand walks split tiles down to the cells whose answer is (or would be) used.
func (g *gathering) expand(cells []cell) []leaf {
	var out []leaf
	var walk func(c cell)
	walk = func(c cell) {
		if !g.region.touches(c) {
			return
		}
		key := tileKey(g.category, c)
		st := g.cache.state(key, g.now)
		if st == tileFresh && g.cache.Tiles[key].Split {
			for _, ch := range c.children() {
				walk(ch)
			}
			return
		}
		out = append(out, leaf{c, st})
	}
	for _, c := range cells {
		walk(c)
	}
	return out
}

// unverified lists the networks in unverified tiles whose version no answer
// confirmed lately.
func (g *gathering) unverified(leaves []leaf) []string {
	var out []string
	for _, l := range leaves {
		if l.state != tileUnverified {
			continue
		}
		for n := range g.cache.Tiles[tileKey(g.category, l.cell)].Versions {
			if g.needsCheck(n) && !slices.Contains(out, n) {
				out = append(out, n)
			}
		}
	}
	return out
}

func (g *gathering) needsCheck(network string) bool {
	nv := g.cache.Networks[network]
	return nv == nil || g.now.Sub(nv.Seen) > versionCheckEvery
}

// checkVersions confirms the networks' versions with live answers: first the
// cell at the origin, which the user needs most anyway, then, if some network
// is not there, one probe in central Bucharest, where all of them are.
func (g *gathering) checkVersions(networks []string) {
	at := g.leafAt(g.origin)
	if t := g.cache.Tiles[tileKey(g.category, at)]; t == nil || g.now.Sub(t.Fetched) > versionCheckEvery {
		g.fetchAll([]cell{at}) // children of a full answer are fetched with the rest
	}
	if slices.ContainsFunc(networks, g.needsCheck) {
		if f, err := fetchCircle(g.category, probePoint, 2); err == nil {
			g.fetched++
			for _, s := range f.stations {
				g.cache.observeNetwork(s.Network, s.Updated, g.now)
			}
		}
	}
	g.checked = true
}

// leafAt follows split tiles down to the cell containing p.
func (g *gathering) leafAt(p point) cell {
	c := cellAt(p)
	for c.level < maxLevel {
		key := tileKey(g.category, c)
		if t := g.cache.Tiles[key]; t == nil || !t.Split || g.cache.state(key, g.now) != tileFresh {
			break
		}
		for _, ch := range c.children() {
			if ch.distKm(p) == 0 {
				c = ch
				break
			}
		}
	}
	return c
}

// fetchAll fetches the cells, a few at a time, and returns the children of
// those that came back full.
func (g *gathering) fetchAll(cells []cell) []cell {
	type answer struct {
		cell cell
		f    fetched
		err  error
	}
	answers := make([]answer, len(cells))
	var wg sync.WaitGroup
	sem := make(chan struct{}, fetchWorkers)
	for i, c := range cells {
		wg.Add(1)
		go func() {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			f, err := fetchCircle(g.category, c.center(), c.radiusKm())
			answers[i] = answer{c, f, err}
		}()
	}
	wg.Wait()

	var next []cell
	for _, a := range answers {
		key := tileKey(g.category, a.cell)
		if a.err != nil {
			g.failed++
			continue
		}
		g.fetched++
		full := len(a.f.stations) >= fullCount || len(a.f.products) >= fullCount
		split := full && a.cell.level < maxLevel
		g.cache.store(key, a.f, split, g.now)
		if split {
			for _, ch := range a.cell.children() {
				if g.region.touches(ch) {
					next = append(next, ch)
				}
			}
		}
	}
	return next
}

// summary tells where the data came from, for the footer.
func (g *gathering) summary() string {
	parts := []string{fmt.Sprintf("%d zone din cache, %d cereri noi", g.fromCache, g.fetched)}
	if g.failed > 0 {
		parts = append(parts, fmt.Sprintf("%d zone indisponibile", g.failed))
	}
	if len(g.stale) > 0 {
		parts = append(parts, "prețuri mai vechi pentru "+strings.Join(g.stale, ", "))
	}
	return strings.Join(parts, "; ")
}
