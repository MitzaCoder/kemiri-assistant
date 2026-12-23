# irc — implementation notes

Go, standard library only. The server builds the connector from repository sources, not from a tool call.
`go test ./...` covers the guard, the seat model, the rules engine and the
request payloads (no network).

## Source of truth

There is no public API documentation. Everything here was read from the site's own Angular
bundle (`https://interregional.ro/main.*.js` plus its lazy chunks): the environment module
holds the hosts, subscription keys and fixed sale constants; the order, reservation and
payment services hold the request shapes.

## Hosts

| Purpose | URL |
|---|---|
| Web API | `https://lotusticket-web-api.icybush-21e1fb19.westeurope.azurecontainerapps.io/api` |
| Auth (Azure AD B2C) | `https://account.interregional.ro/78e7c012-…/B2C_1_lotus_website_irc_2025` |

Before the first API call, the connector reads the public home page and its
main script from `https://interregional.ro`. It never runs site code or follows
redirects. It accepts a single `WEB_API_KEY` field (32 lowercase hex digits)
and caches it for one day in the private account directory. HTTP 401/403
clears that cache for the next command, without replaying a purchase.
Account endpoints also require the user's bearer token.

`IRC_API_BASE` redirects the client at a fake server on this computer (a loopback
address, as the client sends the user's token there); the tests use it.

## Login

Standard authorization-code + PKCE against the B2C user flow, driven without a browser:

1. `GET …/oauth2/v2.0/authorize` → HTML containing `var SETTINGS = {csrf, transId}`.
2. `POST …/SelfAsserted` with `email`, `password`, the CSRF header → `{"status":"200"}`.
3. `GET …/api/CombinedSigninAndSignup/confirmed` → 302 with `#code=…`.
4. `POST …/oauth2/v2.0/token` with the verifier → access token (1 h) + refresh token (24 h).

Cached in the private account directory (0600). The token endpoint needs an
`Origin` header — it's a SPA client, so token requests must look cross-origin.

## Endpoints used

| Call | Notes |
|---|---|
| `GET /stations/getStations` | cached for a day in the state dir |
| `GET /solutions/getSolutions?departure=&arrival=&tripDate=` | takes station **names**, not ids, despite the parameter names; date `YYYY-MM-DD` |
| `GET /classNames/getTrainClassNames?trainIds=&…&tripDate=` | per-train classes; `isReservationMandatory` drives seat selection |
| `GET /Prices/getAvailableTicketPrice?classId=&distance=&tierId=&tripDate=&discountId=&isSeated=` | fare; `priceId` goes into the order |
| `GET /discounts/getOnlineTicketDiscounts` | `intreg` (1), `copii` (5) |
| `POST /trains/getSeatsAvailability` | seat map; read-only despite being a POST |
| `POST /Orders/AddOrder` | creates the order, returns `orderId` + `ticketId` per ticket |
| `POST /reservations/make` | one request per leg, all passengers inside |
| `GET /Orders/RecalculateOrder?OrderId=` | re-totals after reservations; body not relied on |
| `POST /reservations/delete` | `{reservationIds, requestInfo}` — `cart release` |
| `POST /payment/netopiaPayment` | `{orderId, amount}` → Netopia `paymentURL` |
| `GET /Orders/GetOrdersByUser?startDate=&endDate=` | history |

Errors come back as HTTP 200 with a non-empty `errorResponses`, so every response is checked
for it. Upstream failures echo internal request headers including a bearer token; `apiError`
truncates at `Headers:` so it never reaches the output.

Request envelope for train/reservation calls:

```json
{"requestId": "<uuid4>", "appName": "IRC_WebApp", "requestedServiceName": "MakeReservation",
 "requestDate": "<ISO8601>", "securityField": "<requestId><requestDate>"}
```

`securityField` is just the concatenation — no signature. Fixed online-sale constants from
the bundle: `paymentMethodId 5`, `userId 112`, `deviceId 1571`.

## Purchase flow

`AddOrder` → `reservations/make` (needs `orderId` **and** the `ticketId`s it returned) →
`RecalculateOrder` → `payment/netopiaPayment`. Steps 1–3 charge nothing; an unpaid order
lapses and seat holds expire after ~10 minutes. The site refuses sales within 15 minutes of
departure and caps an order at 6 tickets.

The last step only opens a payment session: it returns the Netopia page, which the user pays
on. The CLI holds no card, and in the apps that page is handed over as a `train.payment`
card (`widget.go`) they tap, so the browser's saved card and the bank's 3-D Secure do the
work. No browser is opened on the server.

### Order totals and reservations

- **The amount lives only on the server.** The order showed `totalPrice` 28.50 = fare 22 +
  reservation 6.50; local arithmetic can't know the fee. `cart order` and `cart pay` read
  the total from `GetOrdersByUser` (there is no working single-order read — `orders/id`
  returns 404) and refuse to continue if it can't be read.
- **`totalPrice` goes stale after a release**: it still said 28.50 with no seat held, so
  `cart pay` also checks that the order still holds the seats the user chose.
- The `reservations/make` response doesn't use `seat.number`/`carNumber` (the web app reads
  `seat.car`/`seat.seatNumber`), so seats are read back from the order record instead.
- Unpaid orders keep status `Created`; there is no delete endpoint, they lapse.

## The guard (`guard.go`)

An `http.RoundTripper` under the client classifies every request as read / write / payment
and refuses anything above the level the running command unlocked (`allowedEffect`, raised
only inside `cart order` and `cart pay`). It also rejects requests to unexpected hosts, and
in dry-run mode records writes instead of sending them. Read-only POSTs and the mutating
`RecalculateOrder` GET are listed explicitly, since method alone doesn't say enough.

Payment additionally needs `IRC_ALLOW_PAYMENT=1` and an HMAC `--confirm` token bound to
(order id, amount) under a per-machine key in `confirm.key`, and the order, amount and seats
are re-read from the server first. Nothing here charges anything: the payment page is the
user's to pay on. No card data exists in the CLI at all — `card.json` and `--autofill` are
gone, so nothing can print a number or a CVV into a chat.

## Seat model (`seats.go`, `pick.go`)

The API gives cars → cabins → seats with `row`, `column` (1–4), `isWindowed`, `hasTable`,
`isFacedTowardFrontOfCar`, `isReserved` and a class. Derived locally:

- **aisle** — column 2 or 3, or the lone seat on its side (first class is 2+1).
- **end-row** — first or last row of the car, by the doors.
- **neighbour-free** — the seat beside it on the same side is free or doesn't exist.
- **face-to-face** — consecutive rows where the lower faces the car back and the upper its
  front, so the passengers look at each other (across a table when `hasTable`).

Orientation is relative to the car. The car's own direction on the train is unknown, so the
CLI never claims a seat faces the direction of travel.

Ranking: candidate groups come from small row windows (per cabin, per side and across the
aisle); `--require` filters, `--prefer` is weighted 64, 32, 16 … so the first preference
dominates, `--avoid` subtracts, and the arrangement and cabin emptiness add a little. Scores
are normalised to 0–100 and `unmet` records what was given up. Results are diversified so
the list isn't five variations of one bay.
