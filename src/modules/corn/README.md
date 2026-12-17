# The Cornellian (`corn`)

Cornell University's official yearbook: the work around what its Shopify store sells.

**Shopify is the source of truth for orders, products and money, and this module only reads it.**
There is no checkout, payment, product editing or fulfilment here, and nothing emails a buyer (the
"Dedication Orders" sheet's own automation does). Where the data comes from and how to connect
Shopify: `docs/cornellian.md`. Decisions: `docs/DECISIONS.md`, CORN-1 to CORN-7.

## The tabs

| Tab | What it is for |
| --- | --- |
| Today | Late work, new dedication orders, buyers missing the form, ads missing files, what is due this week; one button each |
| Dedications | One row per dedication: Paid → Form submitted → In design → Proof sent → Approved → Placed on page |
| Ads | Freshman Register ads: Paid → Files received → In design → Approved → Placed |
| Production | The book's sections and pages, as a list or a board |
| Calendar | Every date: deadlines, pages, sections, dedications, ads |
| Sales | Read only, this year next to last year (managers) |
| Data, Activity log, Settings, How to test | The console's shared pages inside the app, plus where the data comes from |

Update data (under Dedications) brings in the sheet, the form answers and Shopify's order export.

## The code

| File | What is in it |
| --- | --- |
| `types.ts`, `rules.ts` | The stages and what may follow what |
| `import-parse.ts` | Reads the three files, and works out dedications and ads from order lines |
| `matching.ts` | Joins form answers to dedications |
| `services/imports.ts` | Applies an import: repeatable, and never over people's work |
| `services/shopify.ts` | The read-only Admin API connection |
| `sales.ts`, `services/sales.ts` | The Sales numbers |
| `services/today.ts`, `services/calendar.ts` | What is due, late or waiting |
| `seed.ts` | Test mode's made-up orders and pages |

## Who can do what

Managers (business admins) do everything here except delete for good. Staff work on dedications,
ads, pages and the calendar, and see no sales, imports or settings. Executives get the Overview.
