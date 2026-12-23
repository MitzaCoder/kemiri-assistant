package main

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

// webcamStation is one of the cfr.ro station webcams. param is the
// (case-sensitive!) ?statie= value: unknown values silently fall back to
// București Nord, so it is validated.
type webcamStation struct {
	param, id, name string
	aliases         []string
	layout          string
}

var webcamStations = []webcamStation{
	{"BucurestiNord", "buc", "București Nord",
		[]string{"Bucuresti", "Gara de Nord", "Bucuresti Gara de Nord"},
		"Two digital panels side by side: SOSIRI/ARRIVALS (left) and PLECARI/DEPARTURES (right). Columns: TREN NR. | from/to | OPERATOR | ORA | delay (+N min, only when late) | INT. | LIN."},
	{"Brasov", "bra", "Brașov", []string{"Brasov"},
		"Two digital panels side by side: SOSIRI/ARRIVALS (left) and PLECARI/DEPARTURES (right). Columns: TREN NR. | from/to | VIA | ORA | INT. | LIN."},
	{"ClujNapoca", "clj", "Cluj-Napoca", []string{"Cluj", "Cluj Napoca"},
		"Photo of the mechanical PLECARI (departures) board only. Columns: TREN | NUMAR | DESTINATIE | RUTA | ORA | INT. | MIN. | LINIA. No delay column."},
	{"TimisoaraNord", "tim", "Timișoara Nord", []string{"Timisoara", "Timisoara Nord"},
		"Screen capture, two stacked tables: Sosiri din stație (top) and Plecări din stație (bottom). Columns: Tren | Rang | Din/În direcția | Ora | Lin | Int. No delay column."},
	{"Constanta", "con", "Constanța", []string{"Constanta"},
		"Two digital panels side by side: SOSIRI/ARRIVALS (left) and PLECARI/DEPARTURES (right); see Bucuresti Nord for the columns."},
	{"Craiova", "cra", "Craiova", []string{"Craiova"},
		"Two digital panels side by side: SOSIRI/ARRIVALS (left) and PLECARI/DEPARTURES (right); see Bucuresti Nord for the columns."},
	{"Iasi", "ias", "Iași", []string{"Iasi"},
		"Photo of two LCD panels: Plecări (left) and Sosiri (right). Columns: Tren | Nr. | De la / Până la | Ora | Linia (întârzieri). Small text, includes via-stations."},
}

func (w webcamStation) url() string { return webcamBase + "/index.php?statie=" + w.param }

func (w webcamStation) matches(key string) bool {
	keys := append([]string{w.param, w.id, w.name}, w.aliases...)
	return slices.ContainsFunc(keys, func(k string) bool { return normKey(k) == key })
}

func webcamNames() string {
	names := make([]string, len(webcamStations))
	for i, w := range webcamStations {
		names[i] = w.name
	}
	return strings.Join(names, ", ")
}

// jpegSize reads (width, height) from a JPEG's SOF marker; (0, 0) if absent.
func jpegSize(data []byte) (int, int) {
	for i := 2; i+9 < len(data); {
		if data[i] != 0xFF {
			i++
			continue
		}
		mk := data[i+1]
		if mk >= 0xC0 && mk <= 0xCF && mk != 0xC4 && mk != 0xC8 && mk != 0xCC {
			h := int(data[i+5])<<8 | int(data[i+6])
			w := int(data[i+7])<<8 | int(data[i+8])
			return w, h
		}
		if mk == 0x01 || (mk >= 0xD0 && mk <= 0xD9) {
			i += 2
			continue
		}
		ln := int(data[i+2])<<8 | int(data[i+3])
		if ln < 2 {
			break
		}
		i += 2 + ln
	}
	return 0, 0
}

// writeWebcamTemp writes a downloaded board image to a unique file in the
// temporary directory and returns its path. A fresh name per call keeps one
// run from overwriting another's image, and a fixed name would be a
// predictable symlink target in a shared /tmp.
func writeWebcamTemp(id, ext string, data []byte) (string, error) {
	f, err := os.CreateTemp("", "cfr-webcam-"+id+"-*."+ext)
	if err != nil {
		return "", err
	}
	if _, err := f.Write(data); err != nil {
		f.Close()
		os.Remove(f.Name())
		return "", err
	}
	if err := f.Close(); err != nil {
		os.Remove(f.Name())
		return "", err
	}
	return f.Name(), nil
}

// decodeBase64 accepts padded or unpadded base64 with embedded whitespace.
func decodeBase64(s string) ([]byte, error) {
	s = strings.Join(strings.Fields(s), "")
	if b, err := base64.StdEncoding.DecodeString(s); err == nil {
		return b, nil
	}
	return base64.RawStdEncoding.DecodeString(strings.TrimRight(s, "="))
}

type webcamInfo struct {
	Station   string `json:"station"`
	CameraID  string `json:"cameraId"`
	WebcamURL string `json:"webcamUrl"`
	Layout    string `json:"layout"`
}

type webcamShot struct {
	Station          string `json:"station"`
	CameraID         string `json:"cameraId"`
	ImagePath        string `json:"imagePath"`
	Bytes            int    `json:"bytes"`
	Layout           string `json:"layout"`
	WebcamURL        string `json:"webcamUrl"`
	Note             string `json:"note"`
	Width            int    `json:"width,omitempty"`
	Height           int    `json:"height,omitempty"`
	ImageRequestedAt string `json:"imageRequestedAt,omitempty"`
}

func cmdWebcam(station, outFile string) error {
	if station == "" {
		list := make([]webcamInfo, len(webcamStations))
		for i, w := range webcamStations {
			list[i] = webcamInfo{w.name, w.id, w.url(), w.layout}
		}
		return emit(struct {
			Count   int          `json:"count"`
			Webcams []webcamInfo `json:"webcams"`
			Hint    string       `json:"hint"`
		}{len(list), list, "cfr webcam <station> [-o FILE] downloads the latest board image; read the image with vision to transcribe it"})
	}

	key := normKey(station)
	i := slices.IndexFunc(webcamStations, func(w webcamStation) bool { return w.matches(key) })
	if i < 0 {
		return fail(exitNoData, "no webcam in station '%s' — available: %s", station, webcamNames())
	}
	w := webcamStations[i]

	// cfr.ro answers HTTP 500 intermittently (spotted on Iasi): retry.
	var page string
	var err error
	for attempt := range 3 {
		if page, err = tryGet(w.url()); err == nil {
			break
		}
		if attempt < 2 {
			time.Sleep(1500 * time.Millisecond)
		}
	}
	if err != nil {
		return fail(exitRemote, "webcam page unavailable (%v) for %s", err, w.url())
	}
	if rawDump {
		return dumpRaw(page)
	}

	img := captures(page, `src="data:image/(jpeg|jpg|png);base64,([^"]+)"`)
	if len(img) == 0 {
		return fail(exitNoData, "no board image in %s — CFR may have changed the page layout", w.url())
	}
	ext := "jpg"
	if img[0][0] == "png" {
		ext = "png"
	}
	data, err := decodeBase64(img[0][1])
	if err != nil || len(data) < 1000 {
		return fail(exitNoData, "decoded board image looks empty (CFR camera offline?)")
	}
	// Unknown ?statie= values silently fall back to București Nord: verify.
	if served := firstCap(page, `id="background-image-div"\s+data-id="([^"]*)"`); served != "" && served != w.id {
		return fail(exitNoData, "CFR served camera '%s' instead of '%s' (silent fallback) — run 'cfr webcam' to list cameras", served, w.id)
	}

	path := outFile
	if path == "" {
		if path, err = writeWebcamTemp(w.id, ext, data); err != nil {
			return err
		}
	} else {
		if dir := filepath.Dir(path); dir != "" {
			if err := os.MkdirAll(dir, 0o755); err != nil {
				return err
			}
		}
		if err := os.WriteFile(path, data, 0o644); err != nil {
			return err
		}
	}
	shot := webcamShot{
		Station: w.name, CameraID: w.id, ImagePath: path, Bytes: len(data),
		Layout: w.layout, WebcamURL: w.url(),
		Note:             "Photo of the boards in the physical station, refreshed ~once a minute. Read the image visually to transcribe the rows.",
		ImageRequestedAt: firstCap(page, `solicitat(?:ă|a) la ([^<]+)`),
	}
	shot.Width, shot.Height = jpegSize(data)
	return emit(shot)
}
