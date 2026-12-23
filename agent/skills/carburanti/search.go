package main

import (
	"cmp"
	"math"
	"slices"
	"strings"
	"time"
)

type stationHit struct {
	ID         string    `json:"id"`
	Network    string    `json:"network"`
	Brand      string    `json:"brand"`
	Name       string    `json:"name"`
	Product    string    `json:"product"`
	Octane     int       `json:"octane,omitempty"`
	Price      float64   `json:"price"`
	Lat        float64   `json:"lat"`
	Lon        float64   `json:"lon"`
	Address    string    `json:"address"`
	DistanceKm float64   `json:"distanceKm"` // straight line from the origin
	Bearing    float64   `json:"bearing"`
	AlongKm    *float64  `json:"alongKm,omitempty"` // route: how far along it
	OffKm      *float64  `json:"offKm,omitempty"`   // route: how far off it
	Updated    time.Time `json:"updated"`
	Services   []string  `json:"services,omitempty"`
}

type routeInfo struct {
	DistanceKm  float64  `json:"distanceKm"`
	DurationMin float64  `json:"durationMin"`
	CorridorKm  float64  `json:"corridorKm"`
	MaxKm       float64  `json:"maxKm,omitempty"`
	Reused      bool     `json:"reused"`
	Provider    string   `json:"provider"`
	Via         []string `json:"via,omitempty"`
}

type result struct {
	Mode        string       `json:"mode"` // near, route
	Fuel        fuel         `json:"fuel"`
	Origin      origin       `json:"origin"`
	Destination *Place       `json:"destination,omitempty"`
	Route       *routeInfo   `json:"route,omitempty"`
	RadiusKm    float64      `json:"radiusKm,omitempty"`
	Stations    []stationHit `json:"stations"` // cheapest first
	Total       int          `json:"total"`    // before --limit
	Behind      int          `json:"behind,omitempty"`
	Nearest     *stationHit  `json:"nearest,omitempty"`
	Notes       []string     `json:"notes,omitempty"`
	Data        string       `json:"data"`
	At          time.Time    `json:"at"`
}

var brands = map[string]string{
	"PETROM": "Petrom", "OMV": "OMV", "MOL": "MOL", "LUKOIL": "Lukoil",
	"ROMPETROL": "Rompetrol", "SOCAR": "SOCAR", "GAZPROM": "Gazprom",
}

func brandOf(network string) string {
	if b, ok := brands[network]; ok {
		return b
	}
	return network
}

type filters struct {
	fuel   fuel
	brands []string // network ids, lower case; empty: all
}

func parseBrands(s string) []string {
	var out []string
	for _, b := range strings.Split(s, ",") {
		if b = strings.ReplaceAll(normalize(b), " ", ""); b != "" {
			out = append(out, b)
		}
	}
	return out
}

// hits turns products into stations that pass the filters, measured from o.
func hits(products []Product, c *Cache, o point, f filters) []stationHit {
	var out []stationHit
	for _, p := range products {
		s := c.Stations[p.Station]
		if s == nil || !f.fuel.matches(p.Name) {
			continue
		}
		if len(f.brands) > 0 && !slices.Contains(f.brands, strings.ToLower(s.Network)) {
			continue
		}
		at := point{s.Lat, s.Lon}
		h := stationHit{
			ID: s.ID, Network: s.Network, Brand: brandOf(s.Network), Name: s.Name,
			Product: p.Name, Price: p.Price, Lat: s.Lat, Lon: s.Lon, Address: s.Address,
			DistanceKm: round(distKm(o, at), 2), Bearing: math.Round(bearing(o, at)),
			Updated: s.Updated, Services: s.Services,
		}
		if f.fuel.Category == catPetrol || f.fuel.Category == catPetrolPremium {
			h.Octane = octane(p.Name)
		}
		out = append(out, h)
	}
	return out
}

func byPrice(a, b stationHit) int {
	if c := cmp.Compare(a.Price, b.Price); c != 0 {
		return c
	}
	if a.AlongKm != nil && b.AlongKm != nil {
		// Same price on a route: right by the road first, then the sooner one.
		if aOn, bOn := *a.OffKm <= onRoadKm, *b.OffKm <= onRoadKm; aOn != bOn {
			if aOn {
				return -1
			}
			return 1
		}
		return cmp.Compare(*a.AlongKm, *b.AlongKm)
	}
	return cmp.Compare(a.DistanceKm, b.DistanceKm)
}

// Near: the default radius grows until a few stations sell the fuel.
var nearRadii = []float64{5, 10, 20}

const enoughStations = 3

func searchNear(o origin, f filters, radius float64, allDirections bool, c *Cache, now time.Time) (result, *gathering) {
	radii := nearRadii
	if radius > 0 {
		radii = []float64{radius}
	}
	res := result{Mode: "near", Fuel: f.fuel, Origin: o, At: now}
	var g *gathering
	for i, r := range radii {
		g = &gathering{cache: c, now: now, category: f.fuel.Category, region: circle{o.point, r}, origin: o.point}
		all := hits(g.gather(cellsAround(o.point, r)), c, o.point, f)
		all = slices.DeleteFunc(all, func(h stationHit) bool { return h.DistanceKm > r })
		res.RadiusKm, res.Behind = r, 0
		if o.Heading != nil && !allDirections {
			// Driving: what is behind means turning back.
			all = slices.DeleteFunc(all, func(h stationHit) bool {
				behind := h.DistanceKm > 0.5 && angleDiff(h.Bearing, *o.Heading) > 90
				if behind {
					res.Behind++
				}
				return behind
			})
		}
		res.Stations = all
		if len(all) >= enoughStations || i == len(radii)-1 {
			break
		}
	}
	slices.SortFunc(res.Stations, byPrice)
	for i := range res.Stations {
		if res.Nearest == nil || res.Stations[i].DistanceKm < res.Nearest.DistanceKm {
			res.Nearest = &res.Stations[i]
		}
	}
	res.Total = len(res.Stations)
	return res, g
}

// Route: stations within the corridor of the route, from the origin on.
const (
	routeSampleKm = 2.0
	onRoadKm      = 0.3 // closer to the route than this: by the road
)

func searchRoute(o origin, dest Place, via []Place, f filters, corridorKm, maxKm float64, p provider, c *Cache, now time.Time) (result, *gathering, error) {
	var viaPts []point
	var viaNames []string
	for _, v := range via {
		viaPts = append(viaPts, point{v.Lat, v.Lon})
		viaNames = append(viaNames, v.Name)
	}
	rr, reused, err := routeCached(p, o.point, viaPts, point{dest.Lat, dest.Lon}, c, now)
	if err != nil {
		return result{}, nil, err
	}
	line := newPolyline(rr.Points)
	samples := line.samples(routeSampleKm)
	if maxKm > 0 {
		cut := int(math.Ceil(maxKm/routeSampleKm)) + 1
		samples = samples[:min(cut, len(samples))]
	}
	reach := corridorKm + routeSampleKm/2
	g := &gathering{cache: c, now: now, category: f.fuel.Category, region: corridor{samples, reach}, origin: o.point}
	var all []stationHit
	for _, h := range hits(g.gather(cellsAlong(samples, reach)), c, o.point, f) {
		pr := line.project(point{h.Lat, h.Lon})
		behind := pr.Before && h.DistanceKm > onRoadKm
		if behind || pr.OffKm > corridorKm || maxKm > 0 && pr.AlongKm > maxKm {
			continue
		}
		along, off := round(pr.AlongKm, 1), round(pr.OffKm, 2)
		h.AlongKm, h.OffKm = &along, &off
		all = append(all, h)
	}
	slices.SortFunc(all, byPrice)
	d := dest
	res := result{
		Mode: "route", Fuel: f.fuel, Origin: o, Destination: &d, At: now,
		Route: &routeInfo{
			DistanceKm: round(rr.DistanceKm, 1), DurationMin: math.Round(rr.DurationMin),
			CorridorKm: corridorKm, MaxKm: maxKm, Reused: reused, Provider: p.name(), Via: viaNames,
		},
		Stations: all, Total: len(all),
	}
	return res, g, nil
}

func round(v float64, digits int) float64 {
	p := math.Pow(10, float64(digits))
	return math.Round(v*p) / p
}
