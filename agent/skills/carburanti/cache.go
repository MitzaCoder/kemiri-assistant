package main

import (
	"encoding/json"
	"errors"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

// The cache, one JSON file. What it keeps and for how long:
//
//   - Tiles: the answer for one grid cell and one fuel category. Networks
//     report their prices in nationwide batches: every Petrom station
//     carries the same updatedate, as does every OMV, MOL, … station, and a
//     network reports again about once a day, at its own hour. So a tile
//     records, per network, the newest updatedate in it, and the cache keeps
//     the newest updatedate seen for each network anywhere. When a fresh
//     answer shows a network reported again, every older tile of that network
//     is stale at once, wherever it is.
//   - A tile no answer has checked for versionCheckEvery (its networks'
//     versions are not known to be current) is checked by fetching the tile
//     at the query's origin live: the tile the user needs most anyway.
//   - Independently of versions: prices are dropped after priceMaxAge, empty
//     tiles (nobody sells the fuel there) after emptyMaxAge, and the
//     knowledge that a tile is full and split after splitMaxAge.
//
// Filters other than the category (octane, brand, radius, corridor) are
// applied to cached data, so any query over the same cells reuses them.
const (
	cacheVersion      = 1
	versionCheckEvery = 20 * time.Minute
	trustedAge        = time.Hour // a tile this young is used without a version check
	priceMaxAge       = 12 * time.Hour
	emptyMaxAge       = 7 * 24 * time.Hour
	splitMaxAge       = 30 * 24 * time.Hour
	placeMaxAge       = 90 * 24 * time.Hour
	routeMaxAge       = 6 * time.Hour
	maxRoutes         = 20
)

type Station struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Network     string    `json:"network"`
	NetworkName string    `json:"networkName"`
	Address     string    `json:"address"`
	Lat         float64   `json:"lat"`
	Lon         float64   `json:"lon"`
	Updated     time.Time `json:"updated"`
	Services    []string  `json:"services,omitempty"`
}

type Product struct {
	Station string  `json:"station"`
	Name    string  `json:"name"`
	Price   float64 `json:"price"`
}

type Tile struct {
	Fetched  time.Time            `json:"fetched"`
	Split    bool                 `json:"split,omitempty"` // came back full: use the four children
	Products []Product            `json:"products,omitempty"`
	Versions map[string]time.Time `json:"versions,omitempty"` // network → newest updatedate in the tile
}

// NetVersion is the newest batch seen for a network, when it was first seen
// (tiles fetched before then may miss it) and when an answer last showed it
// (so the version is known to be current).
type NetVersion struct {
	Version time.Time `json:"version"`
	Since   time.Time `json:"since"`
	Seen    time.Time `json:"seen"`
}

type Place struct {
	Name    string    `json:"name"`
	Lat     float64   `json:"lat"`
	Lon     float64   `json:"lon"`
	Fetched time.Time `json:"fetched"`
}

type CachedRoute struct {
	To          point     `json:"to"`
	Via         []point   `json:"via,omitempty"`
	Points      []point   `json:"points"`
	DistanceKm  float64   `json:"distanceKm"`
	DurationMin float64   `json:"durationMin"`
	Provider    string    `json:"provider"`
	Fetched     time.Time `json:"fetched"`
}

type Cache struct {
	Version  int                    `json:"version"`
	Tiles    map[string]*Tile       `json:"tiles"`
	Stations map[string]*Station    `json:"stations"`
	Networks map[string]*NetVersion `json:"networks"`
	Places   map[string]*Place      `json:"places"`
	Routes   []*CachedRoute         `json:"routes"`

	path  string
	dirty bool
}

func cachePath() string {
	if p := os.Getenv("CARBURANTI_CACHE"); p != "" {
		return p
	}
	dir, err := os.UserCacheDir()
	if err != nil {
		dir = os.TempDir()
	}
	return filepath.Join(dir, "carburanti", "cache.json")
}

func newCache(path string) *Cache {
	return &Cache{
		Version:  cacheVersion,
		Tiles:    map[string]*Tile{},
		Stations: map[string]*Station{},
		Networks: map[string]*NetVersion{},
		Places:   map[string]*Place{},
		path:     path,
	}
}

// loadCache reads the cache; a missing, unreadable or older-format file
// starts empty.
func loadCache(path string) *Cache {
	c := newCache(path)
	b, err := os.ReadFile(path)
	if err != nil {
		return c
	}
	var disk Cache
	if json.Unmarshal(b, &disk) != nil || disk.Version != cacheVersion {
		return c
	}
	for k, v := range disk.Tiles {
		c.Tiles[k] = v
	}
	maps.Copy(c.Stations, disk.Stations)
	maps.Copy(c.Networks, disk.Networks)
	maps.Copy(c.Places, disk.Places)
	c.Routes = disk.Routes
	return c
}

// save writes the cache if it changed, merged with what another run may have
// written meanwhile (newer entries win), through a temporary file.
func (c *Cache) save(now time.Time) error {
	if !c.dirty {
		return nil
	}
	disk := loadCache(c.path)
	for k, t := range disk.Tiles {
		if mine, ok := c.Tiles[k]; !ok || t.Fetched.After(mine.Fetched) {
			c.Tiles[k] = t
		}
	}
	for k, s := range disk.Stations {
		if mine, ok := c.Stations[k]; !ok || s.Updated.After(mine.Updated) {
			c.Stations[k] = s
		}
	}
	for k, n := range disk.Networks {
		c.observeNetwork(k, n.Version, n.Since)
		c.observeNetwork(k, n.Version, n.Seen)
	}
	for k, p := range disk.Places {
		if mine, ok := c.Places[k]; !ok || p.Fetched.After(mine.Fetched) {
			c.Places[k] = p
		}
	}
	for _, r := range disk.Routes {
		if !slices.ContainsFunc(c.Routes, func(m *CachedRoute) bool { return m.Fetched.Equal(r.Fetched) && m.To == r.To }) {
			c.Routes = append(c.Routes, r)
		}
	}
	c.prune(now)

	b, err := json.Marshal(c)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(c.path), 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(c.path), ".cache-*.json")
	if err != nil {
		return err
	}
	if _, err := tmp.Write(b); err != nil {
		tmp.Close()
		os.Remove(tmp.Name())
		return err
	}
	tmp.Close()
	return os.Rename(tmp.Name(), c.path)
}

// prune drops entries no query would use any more, and stations no tile
// points to.
func (c *Cache) prune(now time.Time) {
	used := map[string]bool{}
	for k, t := range c.Tiles {
		maxAge := priceMaxAge
		switch {
		case t.Split:
			maxAge = splitMaxAge
		case len(t.Products) == 0:
			maxAge = emptyMaxAge
		}
		if now.Sub(t.Fetched) > maxAge {
			delete(c.Tiles, k)
			continue
		}
		for _, p := range t.Products {
			used[p.Station] = true
		}
	}
	maps.DeleteFunc(c.Stations, func(id string, _ *Station) bool { return !used[id] })
	maps.DeleteFunc(c.Places, func(_ string, p *Place) bool { return now.Sub(p.Fetched) > placeMaxAge })
	c.Routes = slices.DeleteFunc(c.Routes, func(r *CachedRoute) bool { return now.Sub(r.Fetched) > routeMaxAge })
	slices.SortFunc(c.Routes, func(a, b *CachedRoute) int { return b.Fetched.Compare(a.Fetched) })
	if len(c.Routes) > maxRoutes {
		c.Routes = c.Routes[:maxRoutes]
	}
}

func (c *Cache) clear() error {
	err := os.Remove(c.path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	return err
}

func tileKey(category string, c cell) string { return category + "/" + c.key() }

func (c *Cache) observeNetwork(id string, version, seen time.Time) {
	n := c.Networks[id]
	if n == nil {
		n = &NetVersion{}
		c.Networks[id] = n
	}
	if version.After(n.Version) {
		n.Version, n.Since = version, seen
	}
	if seen.After(n.Seen) {
		n.Seen = seen
	}
	c.dirty = true
}

// store keeps a fresh answer for a tile and learns the networks' versions from it.
func (c *Cache) store(key string, f fetched, split bool, now time.Time) {
	t := &Tile{Fetched: now, Split: split, Versions: map[string]time.Time{}}
	for _, s := range f.stations {
		if old := c.Stations[s.ID]; old == nil || !old.Updated.After(s.Updated) {
			c.Stations[s.ID] = s
		}
		if s.Updated.After(t.Versions[s.Network]) {
			t.Versions[s.Network] = s.Updated
		}
	}
	for n, v := range t.Versions {
		c.observeNetwork(n, v, now)
	}
	if !split {
		t.Products = f.products
	}
	c.Tiles[key] = t
	c.dirty = true
}

type tileState int

const (
	tileMissing    tileState = iota
	tileStale                // known to be out of date
	tileUnverified           // may be current; its networks were not checked lately
	tileFresh
)

func (c *Cache) state(key string, now time.Time) tileState {
	t := c.Tiles[key]
	if t == nil {
		return tileMissing
	}
	age := now.Sub(t.Fetched)
	switch {
	case t.Split:
		if age > splitMaxAge {
			return tileMissing
		}
		return tileFresh
	case len(t.Products) == 0:
		if age > emptyMaxAge {
			return tileStale
		}
		return tileFresh
	case age > priceMaxAge:
		return tileStale
	}
	verified := true
	for n, v := range t.Versions {
		nv := c.Networks[n]
		if nv == nil {
			verified = false
			continue
		}
		if nv.Version.After(v) && nv.Since.After(t.Fetched) {
			return tileStale
		}
		if now.Sub(nv.Seen) > versionCheckEvery {
			verified = false
		}
	}
	if !verified && age > trustedAge {
		return tileUnverified
	}
	return tileFresh
}

func (s tileState) String() string {
	return [...]string{"missing", "stale", "unverified", "fresh"}[s]
}

// staleNetworks names the networks a stale tile has older prices for.
func (c *Cache) staleNetworks(key string) []string {
	t := c.Tiles[key]
	if t == nil {
		return nil
	}
	var out []string
	for n, v := range t.Versions {
		if nv := c.Networks[n]; nv != nil && nv.Version.After(v) && nv.Since.After(t.Fetched) {
			out = append(out, n)
		}
	}
	slices.Sort(out)
	return out
}

func placeKey(q string) string { return strings.Join(strings.Fields(normalize(q)), " ") }
