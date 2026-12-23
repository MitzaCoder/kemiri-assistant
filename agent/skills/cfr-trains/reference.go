package main

import (
	"fmt"
	"os"
	"strings"
)

// Reference data (stations, trains, nearest stations, network) and the PDF export.

// embeddedList returns the JS array literal `var <name> = [ … ];` embedded
// in the itineraries page.
func embeddedList(name string) (string, error) {
	html, err := httpGet(siteURL("Itineraries"))
	if err != nil {
		return "", err
	}
	a := strings.Index(html, "var "+name+" = [")
	if a < 0 {
		return "", fail(exitNoData, "could not locate embedded %s list", strings.TrimPrefix(name, "available"))
	}
	return sliceFrom(html, a, "];"), nil
}

func cmdStations(pattern string) error {
	seg, err := embeddedList("availableStations")
	if err != nil {
		return err
	}
	type station struct {
		Name      string `json:"name"`
		Important bool   `json:"important"`
	}
	stations := []station{}
	key := normKey(pattern) // diacritic/case-insensitive: 'bucuresti' finds 'București Nord'
	for _, c := range captures(seg, `name: "([^"]+)", isImportant: (true|false)`) {
		if name := decodeEnt(c[0]); strings.Contains(normKey(name), key) {
			stations = append(stations, station{name, c[1] == "true"})
		}
	}
	return emit(struct {
		Count    int       `json:"count"`
		Stations []station `json:"stations"`
	}{len(stations), stations})
}

func cmdTrains(pattern string) error {
	seg, err := embeddedList("availableTrains")
	if err != nil {
		return err
	}
	trains := []string{}
	for _, c := range captures(seg, `"(\d+)"`) {
		if strings.Contains(c[0], pattern) {
			trains = append(trains, c[0])
		}
	}
	return emit(struct {
		Count  int      `json:"count"`
		Trains []string `json:"trains"`
	}{len(trains), trains})
}

func cmdNearby(lat, lng string) error {
	body, err := postSearch(apiURL("Stations/GetNearestStationsName"), append([]field{
		{"latitude", lat},
		{"longitude", lng},
	}, recaptcha...))
	if err != nil {
		return err
	}
	if rawDump {
		return dumpRaw(body)
	}
	type nearStation struct {
		Station    string   `json:"station"`
		DistanceKm *float64 `json:"distanceKm,omitempty"`
	}
	stations := []nearStation{}
	starts := matchStarts(body, `id="button-select-station-name-(\d+)"`)
	for k, s := range starts {
		end := len(body)
		if k+1 < len(starts) {
			end = starts[k+1]
		}
		seg := body[s:end]
		name := firstCap(seg, `font-weight-bold">([^<]+)</span>`)
		if name == "" { // non-important stations use a plain <span class="">
			name = firstCap(seg, `<span class="">([^<]+)</span>`)
		}
		dist := firstCap(seg, `La\s*([\d.,]+)\s*km dep&#x103;rtare`)
		if dist == "" {
			dist = firstCap(seg, `La\s*([\d.,]+)\s*km`)
		}
		stations = append(stations, nearStation{decodeEnt(name), floatPtr(strings.ReplaceAll(dist, ",", "."))})
	}
	return emit(struct {
		Latitude  string        `json:"latitude"`
		Longitude string        `json:"longitude"`
		Count     int           `json:"count"`
		Stations  []nearStation `json:"stations"`
	}{lat, lng, len(stations), stations})
}

func cmdNetwork(outFile string) error {
	data, err := httpGet(baseURL + "/images/RomanianRailwayNetwork.json")
	if err != nil {
		return err
	}
	if outFile == "" {
		return dumpRaw(data)
	}
	if err := os.WriteFile(outFile, []byte(data), 0o644); err != nil {
		return err
	}
	fmt.Fprintf(os.Stderr, "wrote %d bytes to %s\n", len(data), outFile)
	return nil
}

func cmdPdf(from, to, date, outFile string) error {
	fromSlug, toSlug := slugify(from), slugify(to)
	ck, err := confirmationKey(routesHolderURL(fromSlug, toSlug, []field{
		{"DepartureDate", date},
		{"TimeSelectionId", "0"},
		{"MinutesInDay", "0"},
		{"OrderingTypeId", "0"},
		{"ConnectionsTypeId", "1"},
		{"BetweenTrainsMinimumMinutes", ""},
		{"ChangeStationName", ""},
	}))
	if err != nil {
		return err
	}
	body, ctype, err := postForm(siteURL("Itineraries/SaveAsPdf"), []field{
		{"DepartureStationName", fromSlug},
		{"ArrivalStationName", toSlug},
		{"DepartureDate", date},
		{"ConfirmationKey", ck},
		{"IsSearchWanted", "False"},
	})
	if err != nil {
		return err
	}
	// A rate-limited export comes back as a short text body, not a PDF.
	if !strings.Contains(ctype, "pdf") {
		return fail(exitRemote, "expected a PDF, got %s: %s", ctype, truncRunes(clean(body), 200))
	}
	path := outFile
	if path == "" {
		path = "Rute-" + date + ".pdf"
	}
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		return err
	}
	fmt.Fprintf(os.Stderr, "wrote %d bytes (%s) to %s\n", len(body), ctype, path)
	return nil
}
