# Cornell Bigger Beds (`cbb`)

Rents bed extensions (a frame add-on and mattress that turn a Twin XL dorm bed into a 46" or 54"
bed) to Cornell students by the term, with delivery, setup and end-of-term pickup. Students buy on
the business's own Shopify store (cornellbeds.com). Shopify stays the checkout and is **only ever
read**; nothing here can change an order, refund, or message anyone.

## The idea: one bed = one rental

An order line with 6 beds becomes 6 rentals. Each rental moves through

`To deliver → With the student → Picked up`

and the app works out what it needs next (`board.ts`). Every list, count and to-do reads the same
answer, so they cannot disagree.

| Page | What it is for |
| --- | --- |
| Today | Today's stops, late visits, beds to get back, orders to schedule, missing addresses, beds out of use, money owed |
| Rentals | Every bed, searchable; tick several to plan visits or catch up on records |
| Schedule | A week, one day in walking order with a load list, and the phone page for each stop (call, photo, finish, missed) |
| Inventory | Beds owned (typed in), where they are (worked out), out-of-use beds, other items |
| Customers | Everyone in Shopify, with their beds, orders and notes |
| Money | Sales after refunds by month, term and size; every order; charges owed |
| Settings | Term dates, Shopify data, and the console's Business settings and People and access |

## Rules worth knowing

- **Dorm rooms are free text in Shopify.** `_shared/campus/dorms.ts` reads a hall and room only when
  it is certain. Many parents type a home address; those beds show "Address needed". Once a person
  edits an address, no import overwrites it.
- **Old orders.** Shopify never recorded deliveries. A bed whose delivery season is over with no
  record is "Delivery not recorded", and can be confirmed in bulk. The day may be left unknown.
- **Refunds.** Shopify counts a bed as removed even when only a $50 price correction was refunded.
  A bed counts as gone only when at least half its price went back (`unitsKept`).
- **Refunded while out.** The bed stays "With the student" and is listed under "Beds to get back".
- **Term dates are never guessed.** They start empty; the manager sets them.
- **Charges** (damage, missed visits, extensions) are only written down here. Collect in Shopify.

## Shopify

`services/shopify.ts` describes the store; the reading, saving and comparing code is shared in
`src/modules/_shared/shop/`. Live reads run every 15 minutes once `CBB_SHOPIFY_CLIENT_ID` and
`CBB_SHOPIFY_CLIENT_SECRET` are set (see `docs/aws.md`). Until then a manager brings in Shopify's
two CSV exports under Settings › Shopify data. Importing again never creates duplicates.

## Permissions

Managers (business admin) have everything. Crew (business staff) see rentals, the schedule and the
inventory and record visits; money, planning, counts and imports are switched on per person.

## Tests

`rules.test.ts`, `board.test.ts`, `_shared/**/*.test.ts` (unit), `tests/integration/cbb.test.ts`,
`tests/e2e/cbb.spec.ts`.
