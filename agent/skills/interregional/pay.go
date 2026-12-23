package main

// Payment. The CLI holds no card and never posts card data anywhere: `cart
// pay` starts a payment session on the operator's server and returns the
// Netopia page, which the user opens and pays on themselves — with the card
// their browser saved and their bank's 3-D Secure. In the Kemiri Assistant apps the
// page arrives as a card they tap (widget.go, `train.payment`).
//
// Reaching that page is still deliberately awkward:
//
//   - the guard blocks /payment for every command except `cart pay`
//   - `cart pay` needs --confirm <token>, where the token is printed by
//     `cart order` and encodes the order id and the exact amount
//   - the order, the amount and the seats are re-read from the server first
//   - IRC_ALLOW_PAYMENT=1 must be set in the environment

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"os"
	"path/filepath"
)

// ---- Confirmation tokens ------------------------------------------------

// confirmToken binds a payment to one order and amount. It is derived from
// a per-machine secret, so a token cannot be guessed or reused for a
// different order or a higher amount.
func confirmToken(orderID int, amount float64) (string, error) {
	secret, err := machineSecret()
	if err != nil {
		return "", err
	}
	mac := hmac.New(sha256.New, secret)
	fmt.Fprintf(mac, "pay:%d:%.2f", orderID, amount)
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))[:16], nil
}

func machineSecret() ([]byte, error) {
	path := filepath.Join(stateDir(), "confirm.key")
	if raw, err := os.ReadFile(path); err == nil && len(raw) >= 32 {
		return raw, nil
	}
	secret := []byte(uuid4() + uuid4())
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, err
	}
	if err := os.WriteFile(path, secret, 0o600); err != nil {
		return nil, err
	}
	return secret, nil
}

// ---- The payment request ------------------------------------------------

type paymentResp struct {
	NetopiaPayment struct {
		PaymentURL string `json:"paymentURL"`
		OrderID    string `json:"orderId"`
	} `json:"netopiaPayment"`
}

func startPayment(orderID int, amount float64) (paymentResp, error) {
	var resp paymentResp
	body := map[string]any{"orderId": orderID, "amount": amount}
	err := call("POST", "/payment/netopiaPayment", nil, body, true, &resp)
	return resp, err
}
