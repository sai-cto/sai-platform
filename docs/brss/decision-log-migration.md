# Decision log: data migration (to merge into decision-log.md)

- **Importer lives in `scripts/brss-import/`, run with `npx tsx`** — module code may not open bulk transactions (lint), HHMC's importer sits in `scripts/` the same way, and `package.json` is shared config so no npm script was added.
- **Row ids are derived from the Salesforce id (SHA-1 of business + mode + id)** — links between imported rows need no look-ups and a re-run always lands on the same rows; the upsert key is still (business, mode, sf_id).
- **Customers are BRSS's own rows in the shared `customers` table, keyed by that stable id, with the Salesforce User id in `external_ref`** — the table has no sf_id column and no unique index to upsert on; no other business's rows are read or written.
- **Customers = portal users plus any user who owns an order, visit or item; 26 internal/system Salesforce logins are left out** — they are staff and automation accounts, not customers.
- **Placeholder names ("Customer" + last 6 of the Salesforce id) until the final sync** — the cloud export deliberately has no names or contact details; the importer fills real fields whenever the export carries them and never overwrites columns the export lacks.
- **Order subtotal, tax, total, tip and discount are copied from Salesforce, not recomputed** — imported history must show what Salesforce showed; the report proves the new formula gives the same numbers on every order.
- **Paid total per order = Charge payments minus refunds; Authorize ($1 card checks) and 0-Amount records are imported but never counted as money** — matches how Salesforce totals were reported.
- **A payment marked Refunded with no refund amount is treated as refunded in full (3 records)** — Salesforce recorded no amount; listed by id in the report.
- **Line paid/unpaid is derived (N newest lines unpaid when the order has N unpaid items) and line kind comes from the product** — `OrderItem.Status__c` and `Article__c` were not readable by the connector; the count per order is exact.
- **Storage expiration date is computed (effective date + term)** — Salesforce's own field was not readable; the importer prefers Salesforce's value when present.
- **Appointment statuses are imported as they are (17,153 old visits stay "Confirmed"); a missing status becomes Unconfirmed (147); the one visit with no type is left out** — history is not rewritten, and a visit needs a type to be shown.
- **Completed, cancelled and no-show visits are imported locked** — a finished visit was closed to crews in Salesforce too.
- **Salesforce error-log rows (742, all "Go-live") are imported as resolved issues** — they are history from before the move and would otherwise bury the open-issues list.
- **Six fee products with no Salesforce product are added once, by name; settings are added only when missing** (`--reset-settings` restores them) — a re-run must not undo a manager's price or settings changes. "Charge for overdue storage" is imported OFF.
- **First import clears only BRSS demo rows (brss_* tables, BRSS business, live mode, made by the seed) and archives, not deletes, the 16 fake demo customers of BRSS live** — every delete is asserted to be on a `brss_` table with business and mode filters, and it never runs again once an imported order exists.
- **The importer refuses any database not on this machine and the automated-test database** — no deploys, and tests keep their fake data.
- **Zip ranges are stored zero-padded (3-digit prefixes or 5-digit zips)** — Salesforce held them as numbers, which loses leading zeros.
