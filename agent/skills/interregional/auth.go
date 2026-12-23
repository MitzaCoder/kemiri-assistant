package main

// Login to the interregional.ro account (Azure AD B2C, user flow
// B2C_1_lotus_website_irc_2025) without a browser: the same authorization
// code + PKCE flow the web app runs through MSAL, with the sign-in form
// posted directly. Tokens are cached; the refresh token lasts 24 h and the
// stored credentials are used to log in again after that.

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const (
	authHost     = "account.interregional.ro"
	authTenant   = "https://account.interregional.ro/78e7c012-8f06-4e7c-bc5d-af22a139a5b0"
	authPolicy   = "B2C_1_lotus_website_irc_2025"
	authClientID = "9c15330d-3356-4ce9-8cb7-505b174d1cc4"
	authRedirect = "https://interregional.ro"
	authScope    = "https://lotussoft.onmicrosoft.com/website-development-api/api.web openid offline_access profile"
)

type credentials struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type tokenCache struct {
	AccessToken    string    `json:"access_token"`
	RefreshToken   string    `json:"refresh_token"`
	AccessExpires  time.Time `json:"access_expires"`
	RefreshExpires time.Time `json:"refresh_expires"`
}

func stateDir() string { return os.Getenv("IRC_STATE_DIR") }

func tokenPath() string { return filepath.Join(stateDir(), "token.json") }

// readPrivateJSON loads a JSON file that must not be readable by others.
func readPrivateJSON(path string, v any) error {
	st, err := os.Stat(path)
	if err != nil {
		return err
	}
	if st.Mode().Perm()&0o077 != 0 {
		return fail(exitUsage, "%s is accessible by other users (mode %o) — run: chmod 600 %s",
			path, st.Mode().Perm(), path)
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	if err := json.Unmarshal(raw, v); err != nil {
		return fail(exitUsage, "%s: %v", path, err)
	}
	return nil
}

// writePrivateJSON writes v atomically with mode 0600.
func writePrivateJSON(path string, v any) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

var account credentials

// accessToken returns a valid bearer token, refreshing or logging in as needed.
func accessToken() (string, error) {
	var tc tokenCache
	if err := readPrivateJSON(tokenPath(), &tc); err == nil {
		if time.Until(tc.AccessExpires) > 2*time.Minute {
			return tc.AccessToken, nil
		}
		if tc.RefreshToken != "" && time.Until(tc.RefreshExpires) > 2*time.Minute {
			if fresh, err := refreshToken(tc.RefreshToken); err == nil {
				return fresh.AccessToken, nil
			}
		}
	}
	fresh, err := login()
	if err != nil {
		return "", err
	}
	return fresh.AccessToken, nil
}

var settingsRe = regexp.MustCompile(`var SETTINGS = (\{.*?\});`)

// login runs the B2C sign-in with the stored credentials and caches tokens.
func login() (tokenCache, error) {
	creds := account
	if creds.Email == "" || creds.Password == "" {
		return tokenCache{}, fail(exitAuth, "Set Interregional in Settings → General → Skill accounts")
	}
	jar, _ := cookiejar.New(nil)
	c := &http.Client{
		Timeout:       httpClient.Timeout,
		Transport:     httpClient.Transport,
		CheckRedirect: httpClient.CheckRedirect,
		Jar:           jar,
	}

	verifier := base64.RawURLEncoding.EncodeToString([]byte(uuid4() + uuid4()))
	sum := sha256.Sum256([]byte(verifier))
	challenge := base64.RawURLEncoding.EncodeToString(sum[:])
	base := authTenant + "/" + authPolicy

	authz := base + "/oauth2/v2.0/authorize?" + url.Values{
		"client_id":             {authClientID},
		"response_type":         {"code"},
		"redirect_uri":          {authRedirect},
		"scope":                 {authScope},
		"code_challenge":        {challenge},
		"code_challenge_method": {"S256"},
		"response_mode":         {"fragment"},
		"state":                 {uuid4()},
		"nonce":                 {uuid4()},
	}.Encode()
	page, err := getText(c, authz)
	if err != nil {
		return tokenCache{}, err
	}
	m := settingsRe.FindStringSubmatch(page)
	if m == nil {
		return tokenCache{}, fail(exitAuth, "login page changed: SETTINGS not found")
	}
	var settings struct {
		CSRF    string `json:"csrf"`
		TransID string `json:"transId"`
	}
	if err := json.Unmarshal([]byte(m[1]), &settings); err != nil || settings.CSRF == "" {
		return tokenCache{}, fail(exitAuth, "login page changed: unreadable SETTINGS")
	}

	form := url.Values{"request_type": {"RESPONSE"}, "email": {creds.Email}, "password": {creds.Password}}
	req, _ := http.NewRequest("POST", base+"/SelfAsserted?"+url.Values{"tx": {settings.TransID}, "p": {authPolicy}}.Encode(),
		strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8")
	req.Header.Set("X-CSRF-TOKEN", settings.CSRF)
	req.Header.Set("X-Requested-With", "XMLHttpRequest")
	resp, err := c.Do(req)
	if err != nil {
		return tokenCache{}, fail(exitRemote, "Network error during train login.")
	}
	if resp.StatusCode == http.StatusTooManyRequests {
		resp.Body.Close()
		return tokenCache{}, fail(exitRemote, "Login rate limit (HTTP 429). Wait before retrying.")
	}
	var sa struct {
		Status  string `json:"status"`
		Message string `json:"message"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&sa)
	resp.Body.Close()
	if sa.Status != "200" {
		return tokenCache{}, fail(exitAuth, "login rejected")
	}

	confirmed := base + "/api/CombinedSigninAndSignup/confirmed?" + url.Values{
		"rememberMe": {"false"}, "csrf_token": {settings.CSRF}, "tx": {settings.TransID}, "p": {authPolicy},
	}.Encode()
	resp, err = c.Get(confirmed)
	if err != nil {
		return tokenCache{}, fail(exitRemote, "Network error during train login.")
	}
	resp.Body.Close()
	loc, _ := url.Parse(resp.Header.Get("Location"))
	if loc == nil {
		return tokenCache{}, fail(exitAuth, "login: no redirect after sign-in (HTTP %d)", resp.StatusCode)
	}
	frag, _ := url.ParseQuery(loc.Fragment)
	code := frag.Get("code")
	if code == "" {
		return tokenCache{}, fail(exitAuth, "login: no authorization code")
	}
	return redeem(url.Values{
		"grant_type":    {"authorization_code"},
		"code":          {code},
		"code_verifier": {verifier},
		"redirect_uri":  {authRedirect},
	})
}

func refreshToken(rt string) (tokenCache, error) {
	return redeem(url.Values{"grant_type": {"refresh_token"}, "refresh_token": {rt}})
}

// redeem calls the token endpoint and caches the result.
func redeem(form url.Values) (tokenCache, error) {
	form.Set("client_id", authClientID)
	form.Set("scope", authScope)
	req, _ := http.NewRequest("POST", authTenant+"/"+authPolicy+"/oauth2/v2.0/token", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Origin", authRedirect) // SPA client: token requests must be cross-origin
	resp, err := httpClient.Do(req)
	if err != nil {
		return tokenCache{}, fail(exitRemote, "Network error during train login.")
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusTooManyRequests {
		return tokenCache{}, fail(exitRemote, "Login rate limit (HTTP 429). Wait before retrying.")
	}
	var t struct {
		AccessToken           string `json:"access_token"`
		RefreshToken          string `json:"refresh_token"`
		ExpiresIn             int    `json:"expires_in"`
		RefreshTokenExpiresIn int    `json:"refresh_token_expires_in"`
		Error                 string `json:"error"`
		ErrorDescription      string `json:"error_description"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&t); err != nil || t.AccessToken == "" {
		return tokenCache{}, fail(exitAuth, "token rejected")
	}
	now := time.Now()
	tc := tokenCache{
		AccessToken:    t.AccessToken,
		RefreshToken:   t.RefreshToken,
		AccessExpires:  now.Add(time.Duration(t.ExpiresIn) * time.Second),
		RefreshExpires: now.Add(time.Duration(t.RefreshTokenExpiresIn) * time.Second),
	}
	return tc, writePrivateJSON(tokenPath(), tc)
}

func getText(c *http.Client, u string) (string, error) {
	resp, err := c.Get(u)
	if err != nil {
		return "", fail(exitRemote, "Network error during train login.")
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", fail(exitRemote, "Network error during train login.")
	}
	if resp.StatusCode != 200 {
		return "", fail(exitRemote, "Train login: HTTP %d", resp.StatusCode)
	}
	return string(raw), nil
}
