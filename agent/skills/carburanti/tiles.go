package main

import (
	"cmp"
	"fmt"
	"math"
	"slices"
)

// The query grid. Monitorul Prețurilor answers circles of at most 5 km and at
// most 50 stations, so every query is split into fixed cells, each fetched as
// the circle around it. Fixed cells make nearby queries share cache entries:
// "near me" a street further on, or a route that crosses the same town, finds
// the cells already there.
//
// A level-0 cell is 0.05° × 0.07° (about 5.6 × 5.5 km in Romania), so its
// circle is ~4 km. A cell that comes back full (50) is split in four, down to
// maxLevel, where cells are ~700 m wide: enough for central Bucharest.
const (
	cellLat   = 0.05
	cellLon   = 0.07
	maxLevel  = 3
	fullCount = 50
	maxRadius = 5.0 // km, the API's limit
)

type cell struct{ level, i, j int }

func (c cell) key() string { return fmt.Sprintf("%d:%d:%d", c.level, c.i, c.j) }

func (c cell) size() (float64, float64) {
	f := math.Ldexp(1, -c.level)
	return cellLat * f, cellLon * f
}

func (c cell) bounds() (lo, hi point) {
	dLat, dLon := c.size()
	lo = point{float64(c.i) * dLat, float64(c.j) * dLon}
	return lo, point{lo.Lat + dLat, lo.Lon + dLon}
}

func (c cell) center() point {
	lo, hi := c.bounds()
	return point{(lo.Lat + hi.Lat) / 2, (lo.Lon + hi.Lon) / 2}
}

// radiusKm is the circle that covers the cell, with a little margin.
func (c cell) radiusKm() float64 {
	_, hi := c.bounds()
	return math.Min(maxRadius, distKm(c.center(), hi)*1.02+0.05)
}

func (c cell) children() []cell {
	i, j, l := c.i*2, c.j*2, c.level+1
	return []cell{{l, i, j}, {l, i + 1, j}, {l, i, j + 1}, {l, i + 1, j + 1}}
}

// distKm is how far p is from the cell, 0 inside it.
func (c cell) distKm(p point) float64 {
	lo, hi := c.bounds()
	q := point{math.Max(lo.Lat, math.Min(hi.Lat, p.Lat)), math.Max(lo.Lon, math.Min(hi.Lon, p.Lon))}
	return distKm(p, q)
}

func cellAt(p point) cell {
	return cell{0, int(math.Floor(p.Lat / cellLat)), int(math.Floor(p.Lon / cellLon))}
}

// region decides which cells a query needs, at any level.
type region interface {
	touches(c cell) bool
}

// circle is "within r km of a point".
type circle struct {
	at point
	r  float64
}

func (q circle) touches(c cell) bool { return c.distKm(q.at) <= q.r }

// corridor is "within r km of a route", checked at samples along it.
type corridor struct {
	samples []point
	r       float64 // corridor half-width plus half the sample step
}

func (q corridor) touches(c cell) bool {
	for _, p := range q.samples {
		if c.distKm(p) <= q.r {
			return true
		}
	}
	return false
}

// cellsAround lists the level-0 cells within r km of p, nearest first.
func cellsAround(p point, r float64) []cell {
	ky, kx := kmPerDeg(p.Lat)
	c0 := cellAt(p)
	di := int(math.Ceil(r/ky/cellLat)) + 1
	dj := int(math.Ceil(r/kx/cellLon)) + 1
	var out []cell
	for i := c0.i - di; i <= c0.i+di; i++ {
		for j := c0.j - dj; j <= c0.j+dj; j++ {
			if c := (cell{0, i, j}); c.distKm(p) <= r {
				out = append(out, c)
			}
		}
	}
	sortCells(out, p)
	return out
}

// cellsAlong lists the level-0 cells within r km of the samples, in route order.
func cellsAlong(samples []point, r float64) []cell {
	seen := map[cell]bool{}
	var out []cell
	for _, p := range samples {
		for _, c := range cellsAround(p, r) {
			if !seen[c] {
				seen[c] = true
				out = append(out, c)
			}
		}
	}
	return out
}

func sortCells(cells []cell, p point) {
	slices.SortStableFunc(cells, func(a, b cell) int {
		return cmp.Compare(distKm(p, a.center()), distKm(p, b.center()))
	})
}
