package main

import (
	"crypto/tls"
	"crypto/x509"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
	_ "time/tzdata" // updatedate is Bucharest time; the static binary carries the zone
)

// Monitorul Prețurilor (Consiliul Concurenței): the networks report their pump
// prices here. Its site and apps use this JSON API; there is no key and no
// documentation, so it is read the way the site reads it.
var mpBase = "https://monitorulpreturilor.info/pmonsvc/Gas"

// The server sends an old intermediate instead of the one that signed its
// certificate. Browsers fetch the right one; Go does not, so it ships here
// (from the certificate's AIA URL, crt.sectigo.com) and the chain is still
// verified against the system roots.
//
//go:embed sectigo-dv-r36.pem
var sectigoDVR36 []byte

var mpClient = newMPClient()

func newMPClient() *http.Client {
	inter := x509.NewCertPool()
	inter.AppendCertsFromPEM(sectigoDVR36)
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.TLSClientConfig = &tls.Config{
		// Verified in VerifyConnection, with the missing intermediate added.
		InsecureSkipVerify: true,
		VerifyConnection: func(cs tls.ConnectionState) error {
			if len(cs.PeerCertificates) == 0 {
				return errors.New("no server certificate")
			}
			opts := x509.VerifyOptions{DNSName: cs.ServerName, Intermediates: inter.Clone()}
			for _, c := range cs.PeerCertificates[1:] {
				opts.Intermediates.AddCert(c)
			}
			_, err := cs.PeerCertificates[0].Verify(opts)
			return err
		},
	}
	return &http.Client{Timeout: 20 * time.Second, Transport: tr}
}

var client = &http.Client{Timeout: 20 * time.Second}

func getJSON(c *http.Client, u string, v any) error {
	req, err := http.NewRequest(http.MethodGet, u, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", "application/json")
	resp, err := c.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return err
	}
	if resp.StatusCode/100 != 2 {
		return fmt.Errorf("%s: HTTP %s", hostOf(u), resp.Status)
	}
	if err := json.Unmarshal(body, v); err != nil {
		return fmt.Errorf("răspuns neașteptat de la %s: %w", hostOf(u), err)
	}
	return nil
}

func hostOf(u string) string {
	if p, err := url.Parse(u); err == nil {
		return p.Host
	}
	return u
}

type mpItems struct {
	Stations []struct {
		ID         string `json:"id"`
		Name       string `json:"name"`
		UpdateDate string `json:"updatedate"`
		Network    struct {
			ID   string `json:"id"`
			Name string `json:"name"`
		} `json:"network"`
		Addr struct {
			Text     string `json:"addrstring"`
			Location struct {
				Lat float64 `json:"Lat"`
				Lon float64 `json:"Lon"`
			} `json:"location"`
		} `json:"addr"`
	} `json:"Stations"`
	Products []struct {
		StationID string  `json:"stationid"`
		Name      string  `json:"name"`
		Price     float64 `json:"price"`
	} `json:"Products"`
	Services []struct {
		Name      string `json:"name"`
		StationID string `json:"stationid"`
	} `json:"services"`
}

var bucharest, _ = time.LoadLocation("Europe/Bucharest")

// parseUpdate reads "26/09/2026 00:16 " (Bucharest time).
func parseUpdate(s string) time.Time {
	t, err := time.ParseInLocation("02/01/2006 15:04", strings.TrimSpace(s), bucharest)
	if err != nil {
		return time.Time{}
	}
	return t
}

// fetched is one answer of the API: the stations in a circle that sell one
// fuel category, with their prices.
type fetched struct {
	stations []*Station
	products []Product
}

// fetchCircle asks for the stations within r km of p that sell the category,
// nearest first. The API returns nothing (not an error) for r > 5 km, several
// categories at once, or a missing category.
func fetchCircle(category string, p point, r float64) (fetched, error) {
	u := fmt.Sprintf("%s/GetGasItemsByLatLon?lon=%.5f&lat=%.5f&buffer=%d&CSVGasCatalogProductIds=%s&OrderBy=dist",
		mpBase, p.Lon, p.Lat, int(r*1000), category)
	var items mpItems
	if err := getJSON(mpClient, u, &items); err != nil {
		return fetched{}, err
	}
	services := map[string][]string{}
	for _, s := range items.Services {
		services[s.StationID] = append(services[s.StationID], strings.TrimSpace(s.Name))
	}
	var out fetched
	for _, s := range items.Stations {
		out.stations = append(out.stations, &Station{
			ID:          s.ID,
			Name:        strings.TrimSpace(s.Name),
			Network:     s.Network.ID,
			NetworkName: strings.TrimSpace(s.Network.Name),
			Address:     strings.TrimSpace(s.Addr.Text),
			Lat:         s.Addr.Location.Lat,
			Lon:         s.Addr.Location.Lon,
			Updated:     parseUpdate(s.UpdateDate),
			Services:    services[s.ID],
		})
	}
	for _, p := range items.Products {
		if p.Price > 0 {
			out.products = append(out.products, Product{Station: p.StationID, Name: strings.TrimSpace(p.Name), Price: p.Price})
		}
	}
	return out, nil
}
