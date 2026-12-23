package main

import (
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"time"
)

var (
	bundlePath        = regexp.MustCompile(`^/main\.[0-9a-f]{8,64}\.js$`)
	bundleTag         = regexp.MustCompile(`<script\s+src="/?(main\.[0-9a-f]{8,64}\.js)"`)
	subscriptionField = regexp.MustCompile(`[{,]WEB_API_KEY:"([0-9a-f]{32})"`)
)

func siteFile(path string) ([]byte, error) {
	resp, err := httpClient.Get("https://interregional.ro" + path)
	if err != nil {
		return nil, fail(exitRemote, "Cannot reach the train operator website. Try again later.")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fail(exitRemote, "Train operator website returned HTTP %d. Try again later.", resp.StatusCode)
	}
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fail(exitRemote, "Cannot read the train operator website. Try again later.")
	}
	return data, nil
}

func websiteKey() (string, error) {
	page, err := siteFile("/")
	if err != nil {
		return "", err
	}
	scripts := bundleTag.FindAllSubmatch(page, -1)
	if len(scripts) != 1 {
		return "", fail(exitRemote, "The train operator website changed. Update the connector: expected one main script.")
	}
	bundle, err := siteFile("/" + string(scripts[0][1]))
	if err != nil {
		return "", err
	}
	keys := subscriptionField.FindAllSubmatchIndex(bundle, -1)
	if len(keys) != 1 || keys[0][1] == len(bundle) || (bundle[keys[0][1]] != ',' && bundle[keys[0][1]] != '}') {
		return "", fail(exitRemote, "The train operator website changed. Update the connector: expected one valid website key.")
	}
	return string(bundle[keys[0][2]:keys[0][3]]), nil
}

var validWebsiteKey = regexp.MustCompile(`^[0-9a-f]{32}$`)

func websiteKeyPath() string { return filepath.Join(stateDir(), "website.key") }

func cachedWebsiteKey() (string, error) {
	path := websiteKeyPath()
	if info, err := os.Lstat(path); err == nil && info.Mode().IsRegular() && info.Mode().Perm() == 0600 && info.Size() == 32 && time.Since(info.ModTime()) < 24*time.Hour {
		if data, err := os.ReadFile(path); err == nil && validWebsiteKey.Match(data) {
			return string(data), nil
		}
	}
	key, err := websiteKey()
	if err != nil {
		return "", err
	}
	// The state directory is private and commands for one account are serialized.
	// A cache write failure need not interrupt the current request.
	if f, err := os.CreateTemp(stateDir(), "website-*"); err == nil {
		_, writeErr := f.WriteString(key)
		if f.Close() == nil && writeErr == nil && os.Rename(f.Name(), path) == nil {
			return key, nil
		}
		os.Remove(f.Name())
	}
	return key, nil
}
