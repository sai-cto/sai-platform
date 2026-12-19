# Big Red Mailroom (`brm`)

Students have packages sent to 409 College Ave and buy same-day delivery to their dorm room on the
business's Shopify store (bigredmailroom.com). Shopify stays the checkout and is **only ever read**;
nothing here can change an order, refund, or message anyone.

## The idea: one package = one row

`On its way to us → In the mailroom → Out for delivery → Delivered`

An order line becomes one package per unit, with the dorm, room, carrier and tracking number the
product page asked for. A box that arrives with no order is **held**; it joins its order by itself
if one comes in with the same number.

| Page | What it is for |
| --- | --- |
| Today | Time to the cutoff, what must go out, and whatever is stuck |
| Receive | Scan or type, tap the size, next box. Works with a handheld scanner or a phone camera |
| Route | Today's packages ticked in walking order; then door by door, with a photo as proof |
| Packages | Every package, searchable by name, room, order or tracking number |
| Customers | Everyone in Shopify, with their packages, orders and notes |
| Sales | Sales after refunds by month, size and dorm, on-time rate, every order |
| Settings | Cutoffs, prices, Shopify data, Business settings, People and access |

## Rules worth knowing

- **The promise.** The later of "ordered" and "arrived" decides: by the cutoff (7 PM weekdays, 4 PM
  weekends) it is due that day, otherwise the next.
- **Tracking numbers** are compared without spaces or dashes and without USPS's `420 + ZIP` prefix;
  a FedEx barcode matches the number at its end. A scanned number replaces a mistyped one.
- **Nobody knows the number?** The desk asks Shopify once (read only) before saying "No order found".
- **Left at the door needs a photo.** Handing over in person does not.
- **Bigger than paid for.** The difference is written down as owed; collect it in Shopify.
- **Messages** open on the person's own phone, filled in. The app never sends anything itself.
- **Old orders.** Fulfilled in Shopify = delivered. Unfulfilled and older than 14 days = "Old,
  nothing recorded", to be confirmed in bulk.

## Shopify

`services/shopify.ts` describes the store; the reading, saving and comparing code is shared in
`src/modules/_shared/shop/`. Live reads run every 15 minutes once `BRM_SHOPIFY_CLIENT_ID` and
`BRM_SHOPIFY_CLIENT_SECRET` are set (see `docs/aws.md`). Shopify's CSV export has no dorms or
tracking numbers, so this business needs the live connection for daily use.

## Permissions

Managers (business admin) have everything. Runners (business staff) see packages, check them in and
deliver them; sales, corrections and imports are switched on per person.

## Tests

`rules.test.ts`, `board.test.ts`, `_shared/**/*.test.ts` (unit), `tests/integration/brm.test.ts`,
`tests/e2e/brm.spec.ts`.
