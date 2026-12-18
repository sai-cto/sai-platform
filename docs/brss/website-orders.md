# BRSS orders from the website (built, switched OFF)

The customer website (bigredboxes.com) runs on Salesforce today: its order wizards create orders
in Salesforce. **Nothing about that changes.** This builds the other end: a way for a website order
form to send orders to the console, and a **Website orders** screen where managers review them.
It stays off until the managers have tested it and approve it.

The copy of the website that runs on the console itself (docs/brss/customer-site.md) does not use
this: its customers log in and their orders are made, and paid, directly.

## What managers see

**Website orders** (manager section) lists the orders sent in: Waiting, Made into orders, Turned
down. Opening one shows the customer, what the order is for, the visit asked for and anything to
check first:
- the customer already has an open order
- the date has passed
- an unknown building or area
- a supply that is not on the price list

- **Make the order** creates (or reuses, by email) the customer, the order and the visit asked
  for, booked as unconfirmed, in one step, and opens the order. The date rules apply, unless
  "Book the visit even if the date rules say no" is ticked. The usual emails follow ("order
  received", "visit booked"); they go to the test inbox until customers are emailed
  (docs/brss/emails.md).
- **Turn it down** with a reason, for the record. Nothing is sent to the customer: call or email
  them.
- Nothing is booked, charged or emailed by the website itself. Crew cannot see this screen.

## Switching it on (managers test first)

Both are needed. Either one off = the address answers 404 and nothing is saved.

1. **Server (Jai):** in `.env.aws`, `BRSS_WEBSITE_ORDERS=sandbox` (orders land in Test mode; use
   `live` only once approved) and `BRSS_WEBSITE_ORDER_ORIGINS=https://<the site's address>`
   (comma-separated; only these sites may post). Then run `scripts/aws/console-service.sh <current image tag>`.
2. **Managers:** Settings › **Take orders from the website** (in the mode chosen above).

To test without changing the website: post the JSON below from a test page on an allowed address,
or point a copy of the new front end (the `newSite` sandbox) at it.

## What the website side needs

**Address:** `POST https://<console address>/api/public/forms/brss/website-order`

**Request:**
- Sent from the browser, with the page's `Origin`, which must be in `BRSS_WEBSITE_ORDER_ORIGINS`.
- `Content-Type: application/json`, at most 30 kB.
- The browser's CORS preflight (OPTIONS) is answered for allowed sites.
- Include a hidden text field `website` that people never fill in. A bot that fills it gets "ok"
  and nothing is saved.
- At most 5 requests per visitor address per 10 minutes. Also add a rate-limit rule at the site's
  host if it has one.

**Body (JSON):**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `requestId` | string, 8–100 | yes | The site's own unique id for this submission (e.g. a UUID). Sending the same id again saves nothing new, so a retry is safe. |
| `firstName`, `lastName` | string ≤ 80 | yes | |
| `email` | string ≤ 200 | yes | Used to find an existing customer. |
| `phone`, `netId`, `classYear`, `referrer` | string | no | `referrer`: how they found BRSS. |
| `types` | array of `storage`, `ship_to_home`, `ship_to_cornell`, `supplies`, `packing` | yes | Supplies are their own order. |
| `storageTermMonths` | integer 1–24 | for storage | |
| `insuranceExtraDollars` | number | no | Extra cover per item above the included cover. |
| `shipHome` | `{ name, address1, address2, city, state, zip, phone }` | for ship to home | `zip` decides the price. |
| `visit` | `{ type, day, timeWindow, region, building, room, address1, address2, city, state, zip, estimatedBoxes, estimatedNonBoxed, notes }` | no | `type`: pickup, delivery, supplies or packing. `day`: `YYYY-MM-DD`, today or later. `timeWindow`: one of `9 AM - 11 AM`, `11 AM - 1 PM`, `1 PM - 3 PM`, `3 PM - 5 PM`, `5 PM - 7 PM`. `region` and `building` as in the console's lists (an unknown building is booked by address and pointed out). |
| `supplies` | array of `{ name, quantity }` | for supplies | `name` as on the price list (matched ignoring case). |
| `notes` | string ≤ 2000 | no | |

**Answers:**
- `200 {"ok":true}`: saved. Show the customer "thank you, we will confirm by email".
- `400 {"ok":false,"error":"…"}`: show `error` (written for the visitor) and keep what they typed.
- `404`: the form is switched off. Show "please call us" or fall back to the current wizard.
- `413` (too large), `429` (too many, try later), `500` (show "please call us").

**What the website must keep doing itself** (unchanged):
- logins and their emails (code, welcome, forgot and changed password)
- payment: no card details are ever sent here, and a card is saved or charged in the console by
  the office (docs/brss/payments.md)
- prices shown to the customer: the console works the real price out when the order is made

## Code and tests

- `src/modules/brss/services/website-orders.ts`: input checks, saving and the manager actions.
- `pages/website-orders.tsx`.
- The generic website form door: `src/app/api/public/forms/[business]/[form]/route.ts`,
  `formDoor` and `runFormIntake` in `src/core/intake/intake.ts` (decision WEB-5).
- Tests: `tests/integration/brss-website-orders.test.ts`, plus the Website orders test in
  `tests/e2e/brss.spec.ts`.
