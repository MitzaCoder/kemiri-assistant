// cfr — CLI for mersultrenurilor.infofer.ro (Romanian CFR train timetables)
// and the cfr.ro station webcams.
//
// Standard library only. Implements the reverse-engineered flows of the site:
// each search GETs a results-holder page for its ConfirmationKey, then POSTs
// the search and scrapes the returned HTML fragment.
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"regexp"
	"strconv"
	"time"
	_ "time/tzdata" // "today" is computed in Europe/Bucharest on any host
)

const (
	version    = "0.3.0"
	userAgent  = "cfr-cli/" + version + " (agent tool)"
	baseURL    = "https://mersultrenurilor.infofer.ro"
	webcamBase = "https://cfr.ro/gari/camereweb"
)

// Exit codes.
const (
	exitUsage  = 1 // bad invocation
	exitRemote = 2 // HTTP errors, rate limiting (ReCaptchaFailed)
	exitNoData = 3 // unknown station/train, page layout changed
)

// Global options.
var (
	lang    = "ro-RO"
	timeout = 30 * time.Second
	pretty  bool
	rawDump bool
)

// exitError is an error that ends the program with a specific exit code.
type exitError struct {
	code int
	msg  string
}

func (e *exitError) Error() string { return e.msg }

func fail(code int, format string, a ...any) error {
	return &exitError{code, fmt.Sprintf(format, a...)}
}

func emit(v any) error {
	enc := json.NewEncoder(os.Stdout)
	enc.SetEscapeHTML(false)
	if pretty {
		enc.SetIndent("", "  ")
	}
	return enc.Encode(v)
}

// dumpRaw prints a page as CFR sent it. Its text is the site's, not facts
// this CLI read out of it, so the web app is told to treat it as untrusted.
func dumpRaw(s string) error {
	if os.Getenv("KEMIRI_ASSISTANT_UNTRUSTED") == "1" {
		if _, err := io.WriteString(briefOut, untrustedMarker+"\n"); err != nil {
			return err
		}
	}
	_, err := io.WriteString(briefOut, s)
	return err
}

const untrustedMarker = `@@kemiri-assistant-untrusted {"source":"web.cfr"}`

const usage = `cfr — Romanian CFR train data CLI (mersultrenurilor.infofer.ro)

Usage:
  cfr <command> [args] [options]

Commands:
  stations [pattern]                List/search the embedded stations (~1719)
  trains [pattern]                  List/search the embedded train numbers (~1976)
  routes <from> <to> [date]         Search routes (date dd.MM.yyyy, default today)
      --direct                      Direct trains only
      --after HH:MM                 Depart after time (local filter)
      --before HH:MM                Depart before time (local filter)
      --after-arr HH:MM             Arrive after time (local filter)
      --before-arr HH:MM            Arrive before time (local filter)
      --summary                     Drop per-stop details (compact, agent-friendly)
      --order <dep|arr|dur|dist>    Sort order
      --change STATION              Required transfer station
      --min-transfer MIN            Minimum transfer minutes (5,15,30,60,120,180)
      --online-buying / --bikes / --bar / --sleeper   Service filters
      --fares                       Quote fares (adult, 2nd class by default)
      --fare <WholeTicket|TrenPlusCardTicket|ScholarTicket|StudentTicket|ChildTicket|PensionerTicket>
      --service ID                  Class/service id (6=1st class, 7=2nd class, ...)
  train <number> [date]             Full timetable (all branches, stops, km, platform, live)
      --branch CODE                 Only this branch (BranchCode)
  live <number> [date]              Live status (delay, position, report time)
      --branch CODE                 Branch (auto-resolved if omitted)
  live-map                          Live positions of all running trains (~140)
  board <station> [date]            Station departures/arrivals board (live badges)
  webcam [station] [-o FILE]        cfr.ro webcam photo of the physical station board
                                    (no station: list the 7 equipped stations)
  nearby <lat> <lng>                Nearest stations to a coordinate
  network [-o FILE]                 Download railway network GeoJSON
  pdf <from> <to> [date] [-o FILE]  Export route search results as PDF

Global options:
  --lang <ro-RO|en-GB|fr-FR>        Site language (default ro-RO)
  --timeout <ms>                    HTTP timeout (default 30000)
  --pretty                          Pretty-print JSON
  --brief                           Short plain text instead of JSON (routes, board,
                                    train, live) — for answering people
  --raw                             Dump raw HTML/JS fragment instead of JSON (debug)
  -h, --help                        This help
  --version

Notes:
  Dates are dd.MM.yyyy in Romanian time; the site serves today..+29 days.
  Time filters (--after/--before/--after-arr/--before-arr) are applied locally:
  the site always returns the full day's itineraries, so combine them for
  windows and pair with --summary to keep output small.
  Train numbers keep leading zeros ("0079").
  Station names accept diacritics (auto-slugified).
  'cfr webcam' returns a JPEG path only: the station board is an image, read it
  with vision (7 stations: Bucuresti Nord, Brasov, Cluj-Napoca, Timisoara Nord,
  Constanta, Craiova, Iasi).
  Exit codes: 0 ok, 1 usage, 2 remote/blocked, 3 no data/parse error.
`

// routeOpts are the routes-command filters; defaults match the site's form.
type routeOpts struct {
	connections  string // "1" any, "0" direct only
	ordering     string
	timeSel      string // legacy site params, ignored server-side
	minutesInDay string
	minTransfer  string
	change       string
	onlineBuying bool
	bikes        bool
	bar          bool
	sleeper      bool

	fares     bool
	fareType  string
	serviceID int

	// Local time filters in minutes of day; -1 when unset.
	afterDep, beforeDep, afterArr, beforeArr int
	summary                                  bool
}

type cmdArgs struct {
	pos     []string
	routes  routeOpts
	branch  string
	outFile string
}

var (
	dateRe = regexp.MustCompile(`^\d{2}\.\d{2}\.\d{4}$`)
	timeRe = regexp.MustCompile(`^\d{1,2}:\d{2}$`)
)

// hhmmToMin turns "HH:MM" into minutes of day; -1 when malformed.
func hhmmToMin(s string) int {
	if !timeRe.MatchString(s) {
		return -1
	}
	h, _ := strconv.Atoi(s[:len(s)-3])
	m, _ := strconv.Atoi(s[len(s)-2:])
	return h*60 + m
}

func fmtHM(mins int) string { return fmt.Sprintf("%02d:%02d", mins/60, mins%60) }

// romania is the site's timezone: "today" must not depend on the host's TZ.
var romania = must(time.LoadLocation("Europe/Bucharest"))

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}

// dateArg returns pos[i] as a validated date, or today when absent.
func dateArg(pos []string, i int) (string, error) {
	if i >= len(pos) {
		return time.Now().In(romania).Format("02.01.2006"), nil
	}
	if !dateRe.MatchString(pos[i]) {
		return "", fail(exitUsage, "invalid date '%s' — expected dd.MM.yyyy", pos[i])
	}
	return pos[i], nil
}

// parseCommandArgs splits a command's arguments into positionals and options.
func parseCommandArgs(rest []string) (cmdArgs, error) {
	a := cmdArgs{routes: routeOpts{
		connections: "1", ordering: "0", timeSel: "0", minutesInDay: "0",
		fareType: "WholeTicket", serviceID: 7,
		afterDep: -1, beforeDep: -1, afterArr: -1, beforeArr: -1,
	}}
	r := &a.routes
	for k := 0; k < len(rest); k++ {
		opt := rest[k]
		value := func(what string) (string, error) {
			if k+1 >= len(rest) {
				return "", fail(exitUsage, "%s needs %s", opt, what)
			}
			k++
			return rest[k], nil
		}
		var v string
		var err error
		switch opt {
		case "--direct":
			r.connections = "0"
		case "--summary":
			r.summary = true
		case "--after", "--before", "--after-arr", "--before-arr":
			if v, err = value("HH:MM"); err != nil {
				return a, err
			}
			mins := hhmmToMin(v)
			if mins < 0 {
				return a, fail(exitUsage, "invalid time '%s' — expected HH:MM", v)
			}
			switch opt {
			case "--after":
				r.afterDep, r.timeSel = mins, "0"
			case "--before":
				r.beforeDep, r.timeSel = mins, "1"
			case "--after-arr":
				r.afterArr, r.timeSel = mins, "2"
			default:
				r.beforeArr, r.timeSel = mins, "3"
			}
			// Legacy site param (last flag wins; the site ignores it anyway).
			r.minutesInDay = strconv.Itoa(mins)
		case "--order":
			if v, err = value("dep|arr|dur|dist"); err != nil {
				return a, err
			}
			id, ok := map[string]string{"dep": "0", "arr": "1", "dur": "2", "dist": "3"}[v]
			if !ok {
				return a, fail(exitUsage, "invalid --order value")
			}
			r.ordering = id
		case "--change":
			if r.change, err = value("a station"); err != nil {
				return a, err
			}
		case "--min-transfer":
			if r.minTransfer, err = value("minutes"); err != nil {
				return a, err
			}
		case "--online-buying":
			r.onlineBuying = true
		case "--bikes":
			r.bikes = true
		case "--bar":
			r.bar = true
		case "--sleeper":
			r.sleeper = true
		case "--fares":
			r.fares = true
		case "--fare":
			if r.fareType, err = value("a type"); err != nil {
				return a, err
			}
		case "--service":
			if v, err = value("an id"); err != nil {
				return a, err
			}
			if r.serviceID, err = strconv.Atoi(v); err != nil {
				return a, fail(exitUsage, "invalid --service id '%s'", v)
			}
		case "--branch":
			if a.branch, err = value("a code"); err != nil {
				return a, err
			}
		case "-o":
			if a.outFile, err = value("a path"); err != nil {
				return a, err
			}
		default:
			a.pos = append(a.pos, opt)
		}
	}
	return a, nil
}

func run(args []string) error {
	if len(args) == 0 {
		fmt.Print(usage)
		return nil
	}
	var rest []string
	for k := 0; k < len(args); k++ {
		switch a := args[k]; a {
		case "--lang", "--timeout":
			if k+1 >= len(args) {
				return fail(exitUsage, "%s needs a value", a)
			}
			k++
			if a == "--lang" {
				lang = args[k]
			} else if ms, err := strconv.Atoi(args[k]); err == nil && ms > 0 {
				timeout = time.Duration(ms) * time.Millisecond
			} else {
				return fail(exitUsage, "invalid --timeout '%s' — expected milliseconds", args[k])
			}
		case "--pretty", "-p":
			pretty = true
		case "--brief":
			brief = true
		case "--raw":
			rawDump = true
		case "-h", "--help", "help":
			fmt.Print(usage)
			return nil
		case "--version":
			fmt.Println(version)
			return nil
		default:
			rest = append(rest, a)
		}
	}
	if len(rest) == 0 {
		fmt.Print(usage)
		return &exitError{code: exitUsage}
	}

	cmd := rest[0]
	a, err := parseCommandArgs(rest[1:])
	if err != nil {
		return err
	}
	pos := a.pos
	arg := func(i int) string {
		if i < len(pos) {
			return pos[i]
		}
		return ""
	}
	need := func(n int, synopsis string) error {
		if len(pos) < n {
			return fail(exitUsage, "usage: cfr %s", synopsis)
		}
		return nil
	}

	switch cmd {
	case "stations":
		return cmdStations(arg(0))
	case "trains":
		return cmdTrains(arg(0))
	case "routes":
		if err := need(2, "routes <from> <to> [date]"); err != nil {
			return err
		}
		date, err := dateArg(pos, 2)
		if err != nil {
			return err
		}
		return cmdRoutes(pos[0], pos[1], date, a.routes)
	case "train", "live":
		if err := need(1, cmd+" <number> [date]"); err != nil {
			return err
		}
		date, err := dateArg(pos, 1)
		if err != nil {
			return err
		}
		if cmd == "train" {
			return cmdTrain(pos[0], date, a.branch)
		}
		return cmdLive(pos[0], date, a.branch)
	case "live-map":
		return cmdLiveMap()
	case "board":
		if err := need(1, "board <station> [date]"); err != nil {
			return err
		}
		date, err := dateArg(pos, 1)
		if err != nil {
			return err
		}
		return cmdBoard(pos[0], date)
	case "webcam":
		return cmdWebcam(arg(0), a.outFile)
	case "nearby":
		if err := need(2, "nearby <lat> <lng>"); err != nil {
			return err
		}
		return cmdNearby(pos[0], pos[1])
	case "network":
		return cmdNetwork(a.outFile)
	case "pdf":
		if err := need(2, "pdf <from> <to> [date] [-o FILE]"); err != nil {
			return err
		}
		date, err := dateArg(pos, 2)
		if err != nil {
			return err
		}
		return cmdPdf(pos[0], pos[1], date, a.outFile)
	}
	return fail(exitUsage, "unknown command '%s' — try --help", cmd)
}

func main() {
	if err := run(os.Args[1:]); err != nil {
		if err.Error() != "" {
			fmt.Fprintln(os.Stderr, "error:", err)
		}
		code := exitRemote
		var ee *exitError
		if errors.As(err, &ee) {
			code = ee.code
		}
		os.Exit(code)
	}
}
