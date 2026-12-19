# BRSS module rebuild: decision log

Every decision made without asking, newest at the bottom, one line of reason each.
Branch `feature/brss-crm`. Started 2026-12-06.

## What was in the BRSS module before it was erased

Recorded before deleting, as required. All of it held fake demo data only (no real customer ever
used it). It is still in git history on `main` (commit `eacd4e2`).

- **Code** `src/modules/brss/` (38 files, about 10,200 lines): `manifest.ts`, `permissions.ts`,
  `schema.ts`, `entities.ts`, `settings.ts`, `rules.ts`, `actions.ts`, `seed.ts`,
  `services/{appointments,articles,catalog,charges,input,orders,summary}.ts`,
  `pages/` (orders, order, new-order, articles, article, article-edit, schedule, operations,
  pricing, zones, `forms/*`, `order/*`, parts, disclosure, order-fields, appointment-row),
  `README.md`, `RULES.md` (84 rules), `OPEN_QUESTIONS.md` (83 questions).
- **Routes** (staff app): `''` (orders), `orders/new`, `orders/:id`,
  `orders/:id/articles/:articleId`, `articles`, `articles/:id`, `schedule`, `operations`,
  `pricing`, `zones`.
- **Permissions** (8): `brss.orders.read`, `brss.orders.write`, `brss.orders.discount_any`,
  `brss.articles.read`, `brss.articles.write`, `brss.appointments.override`,
  `brss.catalog.read`, `brss.catalog.write`.
- **BRSS-only tables** (14, from migration `0006_brss_module.sql` and later):
  `brss_appointments`, `brss_articles`, `brss_block_buildings`, `brss_buildings`,
  `brss_order_articles`, `brss_order_items`, `brss_orders`, `brss_products`, `brss_regions`,
  `brss_storage_term_products`, `brss_truck_crew`, `brss_warehouses`, `brss_zip_zones`,
  `brss_zone_rates`.
- **Seeds**: `src/modules/brss/seed.ts` (fake orders, articles, appointments, price list).
- **Tests**: `tests/integration/brss.test.ts` (58 tests), `tests/e2e/brss.spec.ts` (6 tests).
- **Not erased** (not module code): `docs/brss-analysis/` (4 analysis notes) and the old
  `docs/screenshots/phase-3|4/brss-*` pictures, which document earlier phases.

## Decisions

| # | Decision | Reason |
|---|---|---|
| 1 | Work in a fresh clone at `/home/user/sai-platform` in the cloud session, not `~/Developer/brss/sai-platform`. | The session runs in a cloud container; the Mac folder could not be attached. Still a separate clone on branch `feature/brss-crm`, so `~/Developer/hhmc` is untouched. |
| 2 | Local Postgres 16 (port 5433) instead of the Docker database. | Docker is not available in the container; same Postgres version, local only. |
| 3 | Read Salesforce through the read-only Salesforce connector (`dispatch_readonly`, SOQL SELECT only) instead of the `sf` CLI. | The `sf` CLI and its authorised orgs live on the Mac. The connector is signed in to production (org `00D61000000JLZvEAO`). The write tool was never called. |
| 4 | "BRSS Admin" = the console's existing `business_admin` role on the BRSS business; "BRSS Staff" = `business_staff`. No new roles. | That is how HHMC's managers and crew are set up; the business, its module and its seed users were already registered, so no shared registration change was needed. |
| 5 | Crew permissions are module permissions switched on for new staff (`brss.crew.use`, `brss.items.read`, `brss.items.write`); everything else is admin-only. | The console already enforces module permissions on the server for every route and service. |
| 6 | Customers are core `customers` rows of the BRSS business plus a BRSS-only `brss_customer_profiles` row; everything else is in `brss_*` tables. | Exactly how HHMC keeps its data: shared tables are separated by business with row-level security; module tables are the module's own. |
| 7 | Payments are BRSS's own `brss_payments` table (records only). The console's shared `payments` table and card processor are not used. | "Record payment saves what was paid and how"; using the shared payments code would pull in the live Authorize.net path. |
| 8 | Business settings (tax, fees, peak dates…) live in a BRSS table `brss_settings` with a BRSS Settings page for admins. | The console's own "Module settings" tab is tech-team only, and switching it on for admins (`adminInApp`) changes shared console behaviour that shared tests pin. |
| 9 | ~~The crew app is part of the staff app (phone-first pages), not the console's separate "field portal".~~ **Replaced by 79** (Part 5): the crew app is the field portal, /field/brss. | The field portal needed a shared session helper for its actions; Part 5 added it. |
| 10 | Kept the table and export names `brss_orders` / `brss_order_items` (and entity keys `brss.order`, `brss.order_item`) and their archive rules. | A shared test (`tests/integration/archive-guard.test.ts`) imports them; shared tests must pass unchanged. |
| 11 | Billable weight uses divisor 139 (a setting). | Salesforce priced with 139 (its screen showed 166); prices must match what customers were charged. |
| 12 | $35 overweight / $50 oversize per term, $10 shrink-wrap, $15 two-person, $20 returned check and a separate $65 no-show fee are manual fee products. | Salesforce had no products for them; staff add them from the charge list, priced on the price list. |
| 13 | One settings row per key in `brss_settings`. | Every change is a separate audited row, and the shared registry test needs at least two rows per table. |
| 14 | New order numbers continue Salesforce's 8-digit sequence. | Staff and customers already know order numbers in that form; no clash with migrated numbers. |
| 15 | Blocked dates and minimum notice are enforced on the server, with a manager-only "Book anyway". | Salesforce checked them only in the browser; delivery-after-pickup can never be overridden. |
| 16 | A late cancellation with a fee keeps the order open; without a fee and with no other visits the order is cancelled. | The fee has to stay collectable on the order. |
| 17 | Fees (late, no-show) are added as unpaid lines, never charged. | No card processing in this phase; the crew or office records the payment. |
| 18 | "Charge overdue storage" migrates OFF. | No card is charged in this phase, so the switch would only add unpaid lines; a manager should turn it on knowingly. Production had it ON since Nov 20 (flagged in the report). |
| 19 | Automatic storage/shipping pricing applies only to items added in this app. | Imported lines were priced by Salesforce and must not be re-priced. |
| 20 | Crew (BRSS Staff) can open only today's visits; managers any day. | Least access for the crew, as the brief asks. |
| 21 | Item locations can be set by crew on a closed visit and by item number. | Locations are set back at the warehouse after the visit closes. |
| 22 | Campus move requests are a new, simple tracker (New, Quoted, Scheduled, Done, Declined). | Salesforce had no object for them; managers tracked them by email. |
| 23 | Two migrations: 0032 drops only the old brss_* tables, 0033 creates the new ones. | Keeps every statement visibly BRSS-only and avoids interactive renames. |
| 24 | Shared components BRSS needed differently (dialog button, attempt key) were copied into the module. | The brief forbids changing shared code; HHMC's copies are module-local too. |
| 25 | BRSS logos are served from a new `public/brss/` folder. | Static files must be under `public/`; the folder holds only BRSS images. |
| 26 | Dashboard heading reads "Dashboard", not the business name. | A shared end-to-end test looks for the business name as the page's only heading. |
| 27 | Returning customers' earlier items can be re-added to a pickup (old "Historical Articles"). | A daily crew capability; they are charged for the new term and lose their old location. |

## Data migration decisions

| # | Decision | Reason |
|---|---|---|
| 28 | **Importer lives in `scripts/brss-import/`, run with `npx tsx`** | module code may not open bulk transactions (lint), HHMC's importer sits in `scripts/` the same way, and `package.json` is shared config so no npm script was added. |
| 29 | **Row ids are derived from the Salesforce id (SHA-1 of business + mode + id)** | links between imported rows need no look-ups and a re-run always lands on the same rows; the upsert key is still (business, mode, sf_id). |
| 30 | **Customers are BRSS's own rows in the shared `customers` table, keyed by that stable id, with the Salesforce User id in `external_ref`** | the table has no sf_id column and no unique index to upsert on; no other business's rows are read or written. |
| 31 | **Customers = portal users plus any user who owns an order, visit or item; 26 internal/system Salesforce logins are left out** | they are staff and automation accounts, not customers. |
| 32 | **Placeholder names ("Customer" + last 6 of the Salesforce id) until the final sync** | the cloud export deliberately has no names or contact details; the importer fills real fields whenever the export carries them and never overwrites columns the export lacks. |
| 33 | **Order subtotal, tax, total, tip and discount are copied from Salesforce, not recomputed** | imported history must show what Salesforce showed; the report proves the new formula gives the same numbers on every order. |
| 34 | **Paid total per order = Charge payments minus refunds; Authorize ($1 card checks) and 0-Amount records are imported but never counted as money** | matches how Salesforce totals were reported. |
| 35 | **A payment marked Refunded with no refund amount is treated as refunded in full (3 records)** | Salesforce recorded no amount; listed by id in the report. |
| 36 | **Line paid/unpaid is derived (N newest lines unpaid when the order has N unpaid items) and line kind comes from the product** | `OrderItem.Status__c` and `Article__c` were not readable by the connector; the count per order is exact. |
| 37 | **Storage expiration date is computed (effective date + term)** | Salesforce's own field was not readable; the importer prefers Salesforce's value when present. |
| 38 | **Appointment statuses are imported as they are (17,153 old visits stay "Confirmed"); a missing status becomes Unconfirmed (147); the one visit with no type is left out** | history is not rewritten, and a visit needs a type to be shown. |
| 39 | **Completed, cancelled and no-show visits are imported locked** | a finished visit was closed to crews in Salesforce too. |
| 40 | **Salesforce error-log rows (742, all "Go-live") are imported as resolved issues** | they are history from before the move and would otherwise bury the open-issues list. |
| 41 | **Six fee products with no Salesforce product are added once, by name; settings are added only when missing** (`--reset-settings` restores them) | a re-run must not undo a manager's price or settings changes. "Charge for overdue storage" is imported OFF. |
| 42 | **First import clears only BRSS demo rows (brss_* tables, BRSS business, live mode, made by the seed) and archives, not deletes, the 16 fake demo customers of BRSS live** | every delete is asserted to be on a `brss_` table with business and mode filters, and it never runs again once an imported order exists. |
| 43 | **The importer refuses any database not on this machine and the automated-test database** | no deploys, and tests keep their fake data. |
| 44 | **Zip ranges are stored zero-padded (3-digit prefixes or 5-digit zips)** | Salesforce held them as numbers, which loses leading zeros. |

## After the first push to `main`

| # | Decision | Reason |
|---|---|---|
| 45 | Screenshots moved to `docs/screenshots/brss/`; BRSS's phone and email are no longer written in code (message sign-off is the business name; the manager alert email is entered on Settings). | The repository's secret and personal-data scan (shared, unchanged) only allows images under `docs/screenshots/` and flags any real contact detail in code; it stopped the first deploy. |
| 46 | The full export (names, emails, phones, addresses, NetIDs, notes, card brand, last 4 and Stripe ids) is made by `scripts/brss-import/export.ts` on the owner's Mac with the `sf` CLI's existing login, GET requests only. | The cloud session cannot reach the Mac or AWS, and customer details should go straight from Salesforce to the website's database without passing through the session. |
| 47 | The importer gains `--target pilot --confirm-host <host>`, using the shared pilot guard (`scripts/lib/pilot-target.ts`) unchanged, and `scripts/aws/import-brss.sh` runs it as a one-off AWS task after an RDS snapshot. | The same proven path HHMC's Movegistics import uses; the shared guard checks the database mark, host, encryption, row-level security and migration level. |
| 48 | Full card numbers are never imported or stored. | Salesforce does not hold them (Stripe does); only brand, last 4 and Stripe reference ids exist, and those are imported. |
| 49 | Performance is its own section in the top row (after Home), not a tab inside Home; Home is the original dashboard again. | The owner asked for it to be "its own thing", as in HHMC, with one row of sections. |
| 50 | Performance draws every chart from the same totals (service donut, year-over-year columns, order types, referral sources, visits, card brands), and a test checks that each chart adds up to its headline. | "100% accurate": a chart that does not add up to the number above it would be wrong. |
| 51 | "All time" spans the first order or visit to today or the last booked visit, so visits booked ahead are in the chart as well as the total. | Found by the add-up test: the columns stopped at today while the total included future bookings. |

## Card payments (Stripe, test mode)

| # | Decision | Reason |
|---|---|---|
| 52 | Stripe, not Authorize.net, for BRSS cards; the adapter follows SARE's (`src/modules/sare/portal/providers/stripe.ts`). | BRSS's customers and saved cards are already at Stripe (imported Stripe ids); HHMC moved to Authorize.net, so SARE's Stripe code is the model. |
| 53 | Card payments run on Test mode data only, with a Stripe test key only; a live key is refused in code and by `set-secret.sh`. | "No live keys, no live charges." A pretend payment on live data would mark a real order paid. |
| 54 | New cards are typed on Stripe Checkout's page; saved cards are charged off-session by reference. | Card details never reach our server (fixes KI-4). |
| 55 | Every charge is an attempt in three steps (begin, ask Stripe outside any database transaction, settle); lines are marked paid only after Stripe confirms, and the attempt's id is Stripe's idempotency key. | Fixes KI-3 (records saved before the charge) and makes a retry or lost answer safe. |
| 56 | Webhook events are stored once by id and only trigger a fresh read from Stripe; a scheduled catch-up asks Stripe about anything unsettled after 10 minutes. | Events arrive twice or not at all; Stripe's own record is the truth. |
| 57 | Late-change fees and the overdue storage charge go to the saved card behind switches, both off by default. | Salesforce did both; managers decide when to turn them on here. |
| 58 | Salesforce-era payments (imported) are refunded by record only. | They were taken with BRSS's live Stripe key, which this app does not hold. |
| 59 | The processor's customer reference has its own table (`brss_card_customers`) rather than a column on the customer profile. | Crew may charge a card at the visit but may not edit customer profiles. |

## Customer emails (Microsoft 365, test inbox until Jai switches customers on)

| # | Decision | Reason |
|---|---|---|
| 60 | BRSS sends through Microsoft Graph as the brss@ mailbox (its address set on the server only, as in 45), with its own Entra app ("SAI BRSS Mail") limited by Exchange RBAC for Applications to that one mailbox; its own small sender, modelled on HHMC's, not HHMC's code. | Salesforce sends from brss@; replies and the Sent copy stay in that mailbox. A module may not depend on another module. |
| 61 | Every email goes to a test inbox, marked [TEST], unless Live AND the server switch `BRSS_MAIL_CUSTOMERS=on` (Jai) AND Settings › "Email customers (Live)" (managers). Test mode never emails a customer. No test inbox: held. The demo site never sends. | "Ship it with sending in a test mode (test inbox only) until Jai turns it on." Two keys: one person cannot email every customer by mistake. |
| 62 | Who gets an email is decided when it is sent, not when it is queued. | Switching customers off stops everything still waiting at once. |
| 63 | Automatic emails wait (10 minutes by default) in Emails before they go; managers can change, skip or send them, write new ones and send again. | Managers asked to see and control what customers get. |
| 64 | "Order Request" and "Order Receipt" are one email here ("We received your BRSS order", with the lines and total). | Salesforce sent both at the same moment. |
| 65 | Reminders are queued once per visit and day (a dedupe key) and checked again when sent; a cancelled visit's waiting emails are skipped. | A reminder must never be sent twice or for a visit that moved. |
| 66 | Staff "URGENT" alert emails, calendar invites and texts are not sent yet. | Alerts are already on the Issues page and Home; invites need calendar access; texts need a Twilio account. Listed in docs/brss/emails.md. |

## Orders from the website (built, switched off)

| # | Decision | Reason |
|---|---|---|
| 67 | The website's order form only sends an order in; it is saved in Website orders and a manager makes the order (and the visit, unconfirmed) or turns it down. Nothing is booked, charged or emailed by the website. | "Change nothing on the website or in how orders flow today. It stays off until managers test and approve it." A person checks every order while it is being tried. |
| 68 | Off unless BOTH the server's `BRSS_WEBSITE_ORDERS` (sandbox or live: where orders land) with `BRSS_WEBSITE_ORDER_ORIGINS`, AND Settings › "Take orders from the website" are on; either off = 404. | Jai controls whether the address exists; the managers decide when they are ready. |
| 69 | The form holds one permission, `brss.website_orders.submit`: it can add a website order and nothing else (no reading, no orders). | The open internet must not reach anything else (WEB-1). |
| 70 | A repeated `requestId` saves nothing new; the customer is found by email when the order is made; problems (an open order, an unknown building or supply, a past date) are shown, not refused. | A retry must never make two orders, and the manager decides. |

## The customer website (copy of bigredboxes.com)

| # | Decision | Reason |
|---|---|---|
| 71 | The console app serves the website, at its own host only; on every other host its pages do not exist, and nothing of the console exists on its host. | One backend and one deploy, with customers' and staff's sessions on different addresses. |
| 72 | Pages are whole HTML documents written by the module, reusing the old site's HTML, styles, scripts and pictures. | "Looks and works exactly like bigredboxes.com." Rebuilding the pages in the console's own components would look different. |
| 73 | It starts on Test mode data, with pretend cards until BRSS's Stripe test key exists. | No live charges; and the console's live data is a copy of Salesforce until the last import, so a live order there would be missed. |
| 74 | Customers from Salesforce set a new password through "Forgot your password?", by email. | Salesforce does not export passwords. The address on their record proves it is them. |
| 75 | Each checkout is written down before the card is charged, then finished or undone; a sweep settles those nobody heard back about. An order is hidden until it is paid. | The old site could save an order and fail the charge, or the other way round. |
| 76 | Cards are typed in Stripe's fields inside the page (a SetupIntent), saved, then charged from the server. | The number never reaches us, and late fees can be charged to the card "you booked with", as today. |
| 77 | Live card payments have their own key, webhook and switch; the code no longer refuses them outright. | The CTO can switch on without a code change, and test and live can still never be mixed. |
| 78 | The storage calculator, the checkout estimate and the campus move form are included though the old site does not show them yet. | The CTO asked for them by name. |

## Crew app (field portal) and crew on each visit

| # | Decision | Reason |
|---|---|---|
| 79 | **The crew app is the field portal, `/field/brss`** (test mode: `/field/brss/test`), not pages in the staff app. It has its own sign-in page, `/field/brss/sign-in`, and a phone frame of its own (who is signed in, Sign out; no console sidebar). Its pages: My visits, a visit, back from a card page, Find item. This replaces decision 9. | Jai's brief: a separate login, crew see only their visits. A portal of its own keeps the console (orders, customers, money) out of the crew's way and out of their reach, and gives the crew one address to save on their phone. |
| 80 | **Each crew member signs in as themselves**, with the same accounts and sign-in methods as the console (on the hosted site: SAI Microsoft 365). No shared truck login, no new password system. A manager or the tech team adds the person to BRSS as BRSS Staff (People and access). | Salesforce used one shared login per truck, so nobody knew who did what. Personal accounts put a name on every change in the activity log. A second password system would be one more thing to secure. |
| 81 | **The staff app is for managers**: each of its pages needs a manager permission (`brss.orders.read` or more). Crew who open the console are sent to `/field/brss`; any staff-app page is "not found" to them. | One place for each kind of person; nothing in the console to stumble into. |
| 82 | **Managers put one or more people on each visit** (appointment page › Crew on this visit; the Appointments list shows who). Stored as the people's account ids on the visit (`brss_appointments.crew_user_ids`). Only the business's active members who can use the crew app can be chosen, up to 8. | Several people go on one truck. Ids, not typed names, so a person is always the same person and a name change follows. |
| 83 | **Crew see and work on a visit only when they are on it, and only on its day** (New York date). Every crew page and every crew change checks both on the server (`services/crew.ts` `openVisit`); any other visit is "not found". Taking someone off a visit takes their access away at once. They also see a read-only list of the visits they are on in the next two weeks. Managers see every visit, in the console and in the crew app. | "Crew see only appointments assigned to them", checked on the server. The coming-up list lets crew plan without opening a visit early (decision 20 stays). |
| 84 | **Existing BRSS visits start with nobody on them**: after this is deployed, managers put crew on the visits (the Appointments list shows "Nobody yet"). The field portal is switched on for BRSS by migration 0049. | The Salesforce truck and field-rep fields name contacts, not console accounts; guessing who is who would be wrong. |
| 85 | **Managers can see the crew app as one crew member**, read-only (`/field/brss/as/<person>`, from "See the crew app as…" and the appointment page). It shows that person's lists exactly; opening a visit from there opens it as the manager. Acting as someone stays super-admin only. | Managers check what a crew member sees without signing in as them. Doing things as someone else is a bigger power, kept for the CTO. |
