package main

import (
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
)

// field is one form/query field; order is preserved on the wire.
type field struct{ key, value string }

// encodeFields form-encodes fields in order, always emitting "k=" for empty
// values (the site needs them present).
func encodeFields(fields []field) string {
	parts := make([]string, len(fields))
	for i, f := range fields {
		parts[i] = url.QueryEscape(f.key) + "=" + url.QueryEscape(f.value)
	}
	return strings.Join(parts, "&")
}

func do(req *http.Request) (*http.Response, []byte, error) {
	req.Header.Set("User-Agent", userAgent)
	resp, err := (&http.Client{Timeout: timeout}).Do(req)
	if err != nil {
		return nil, nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	return resp, body, err
}

// tryGet fetches url, reporting failures instead of turning them into exit
// errors, so callers can retry flaky endpoints.
func tryGet(url string) (string, error) {
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return "", err
	}
	resp, body, err := do(req)
	if err != nil {
		return "", err
	}
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return string(body), nil
}

func httpGet(url string) (string, error) {
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return "", fail(exitRemote, "request failed: %v", err)
	}
	resp, body, err := do(req)
	if err != nil {
		return "", fail(exitRemote, "request failed: %v", err)
	}
	if resp.StatusCode != http.StatusOK {
		return "", fail(exitRemote, "HTTP %d for GET %s", resp.StatusCode, url)
	}
	return string(body), nil
}

// postForm POSTs a urlencoded form; returns the body and its Content-Type.
func postForm(url string, fields []field) (string, string, error) {
	req, err := http.NewRequest(http.MethodPost, url, strings.NewReader(encodeFields(fields)))
	if err != nil {
		return "", "", fail(exitRemote, "request failed: %v", err)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, body, err := do(req)
	if err != nil {
		return "", "", fail(exitRemote, "request failed: %v", err)
	}
	if resp.StatusCode >= 400 {
		return "", "", fail(exitRemote, "HTTP %d for POST %s", resp.StatusCode, url)
	}
	return string(body), resp.Header.Get("Content-Type"), nil
}

// postSearch POSTs a site search and rejects the anti-bot answers the site
// returns as plain-text bodies.
func postSearch(url string, fields []field) (string, error) {
	body, _, err := postForm(url, fields)
	if err != nil {
		return "", err
	}
	switch strings.TrimSpace(body) {
	case "ReCaptchaFailed":
		return "", fail(exitRemote, "server answered ReCaptchaFailed — rate limited, retry later")
	case "ServiceTemporarilyUnavailable":
		return "", fail(exitRemote, "server answered ServiceTemporarilyUnavailable — retry later")
	}
	return body, nil
}

// confirmationKey GETs a results-holder page and extracts the ConfirmationKey
// that authorises the follow-up search POST.
func confirmationKey(holderURL string) (string, error) {
	page, err := httpGet(holderURL)
	if err != nil {
		return "", err
	}
	ck := hiddenField(page, "ConfirmationKey")
	if ck == "" {
		return "", fail(exitNoData, "no ConfirmationKey found — unknown station/train/route? (%s)", holderURL)
	}
	return ck, nil
}

// siteURL builds a localized site URL: siteURL("Itineraries") → …/ro-RO/Itineraries.
func siteURL(path string) string { return baseURL + "/" + lang + "/" + path }

// apiURL builds a localized API URL: apiURL("Trains/GetBasicData").
func apiURL(path string) string { return baseURL + "/api/" + lang + "/" + path }

// recaptcha are the empty token fields every search POST carries.
var recaptcha = []field{{"ReCaptchaV2Token", ""}, {"ReCaptchaV3Token", ""}}
