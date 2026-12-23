package main

import (
	"math"
	"strconv"
	"strings"
)

type point struct {
	Lat float64 `json:"lat"`
	Lon float64 `json:"lon"`
}

const earthKm = 6371.0

func rad(d float64) float64 { return d * math.Pi / 180 }

// distKm is the great-circle distance between two points.
func distKm(a, b point) float64 {
	dLat, dLon := rad(b.Lat-a.Lat), rad(b.Lon-a.Lon)
	h := math.Sin(dLat/2)*math.Sin(dLat/2) + math.Cos(rad(a.Lat))*math.Cos(rad(b.Lat))*math.Sin(dLon/2)*math.Sin(dLon/2)
	return 2 * earthKm * math.Asin(math.Min(1, math.Sqrt(h)))
}

// bearing is the initial compass bearing from a to b, 0–360°.
func bearing(a, b point) float64 {
	y := math.Sin(rad(b.Lon-a.Lon)) * math.Cos(rad(b.Lat))
	x := math.Cos(rad(a.Lat))*math.Sin(rad(b.Lat)) - math.Sin(rad(a.Lat))*math.Cos(rad(b.Lat))*math.Cos(rad(b.Lon-a.Lon))
	return math.Mod(math.Atan2(y, x)*180/math.Pi+360, 360)
}

// angleDiff is the smallest angle between two bearings, 0–180°.
func angleDiff(a, b float64) float64 {
	d := math.Mod(math.Abs(a-b), 360)
	return math.Min(d, 360-d)
}

var compass = []string{"N", "NE", "E", "SE", "S", "SV", "V", "NV"}

func compassPoint(deg float64) string {
	return compass[int(math.Round(deg/45))%8]
}

// kmPerDeg converts degrees to kilometres near lat: one degree of latitude,
// one of longitude.
func kmPerDeg(lat float64) (float64, float64) {
	k := earthKm * math.Pi / 180
	return k, k * math.Cos(rad(lat))
}

// projection is where a point lies relative to a polyline.
type projection struct {
	AlongKm float64 // distance along the line to the closest spot
	OffKm   float64 // distance from the line
	Before  bool    // the point lies before the line's start
}

// polyline is a route with cumulative distances, for projecting points on it.
type polyline struct {
	pts []point
	cum []float64 // km from the start to each point
}

func newPolyline(pts []point) polyline {
	cum := make([]float64, len(pts))
	for i := 1; i < len(pts); i++ {
		cum[i] = cum[i-1] + distKm(pts[i-1], pts[i])
	}
	return polyline{pts: pts, cum: cum}
}

func (l polyline) lengthKm() float64 {
	if len(l.cum) == 0 {
		return 0
	}
	return l.cum[len(l.cum)-1]
}

// project finds the closest spot of the line to p, on a local flat
// approximation (fine for the few kilometres that matter).
func (l polyline) project(p point) projection {
	best := projection{OffKm: math.Inf(1)}
	if len(l.pts) == 1 {
		return projection{OffKm: distKm(p, l.pts[0])}
	}
	ky, kx := kmPerDeg(p.Lat)
	for i := 1; i < len(l.pts); i++ {
		a, b := l.pts[i-1], l.pts[i]
		ax, ay := (a.Lon-p.Lon)*kx, (a.Lat-p.Lat)*ky
		bx, by := (b.Lon-p.Lon)*kx, (b.Lat-p.Lat)*ky
		dx, dy := bx-ax, by-ay
		raw := 0.0
		if seg := dx*dx + dy*dy; seg > 0 {
			raw = -(ax*dx + ay*dy) / seg
		}
		t := math.Max(0, math.Min(1, raw))
		cx, cy := ax+t*dx, ay+t*dy
		if off := math.Hypot(cx, cy); off < best.OffKm {
			best = projection{AlongKm: l.cum[i-1] + t*(l.cum[i]-l.cum[i-1]), OffKm: off, Before: i == 1 && raw < 0}
		}
	}
	return best
}

// from returns the part of the line after the spot closest to p, starting at p.
func (l polyline) from(p point) polyline {
	best, bestD := 0, math.Inf(1)
	for i, q := range l.pts {
		if d := distKm(p, q); d < bestD {
			best, bestD = i, d
		}
	}
	rest := append([]point{p}, l.pts[min(best+1, len(l.pts)-1):]...)
	return newPolyline(rest)
}

// samples returns points every stepKm along the line, ends included.
func (l polyline) samples(stepKm float64) []point {
	if len(l.pts) == 0 {
		return nil
	}
	out := []point{l.pts[0]}
	next := stepKm
	for i := 1; i < len(l.pts); i++ {
		for next <= l.cum[i] {
			seg := l.cum[i] - l.cum[i-1]
			t := 0.0
			if seg > 0 {
				t = (next - l.cum[i-1]) / seg
			}
			a, b := l.pts[i-1], l.pts[i]
			out = append(out, point{a.Lat + t*(b.Lat-a.Lat), a.Lon + t*(b.Lon-a.Lon)})
			next += stepKm
		}
	}
	return append(out, l.pts[len(l.pts)-1])
}

// parsePoint reads "44.43,26.10" (lat,lon).
func parsePoint(s string) (point, bool) {
	a, b, ok := strings.Cut(strings.ReplaceAll(s, " ", ""), ",")
	if !ok {
		return point{}, false
	}
	lat, err1 := strconv.ParseFloat(a, 64)
	lon, err2 := strconv.ParseFloat(b, 64)
	if err1 != nil || err2 != nil || lat < -90 || lat > 90 || lon < -180 || lon > 180 {
		return point{}, false
	}
	return point{lat, lon}, true
}
