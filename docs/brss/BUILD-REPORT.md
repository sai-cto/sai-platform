# BRSS build report

Branch `feature/brss-crm` (from `main` at `eacd4e2`). Written 2026-12-06.

## 1. Ready to replace Salesforce?

**Not yet.** BRSS managers and crew can run a full day without Salesforce, but:

1. **Card payments are in Stripe test mode only, and customers can't book online yet.** Card payments, saved cards and refunds work through Stripe on Test mode data (docs/brss/payments.md); live card charges and the customer booking website still go through Salesforce until the owner approves them.
2. **Customer names and contact details aren't loaded yet.** The cloud export had no personal data, so every migrated customer shows a placeholder name. The final re-sync at cutover, run on your Mac with the `sf` CLI, fills them in.
3. **No email or text actually goes out.** Every message is written and saved to the Outbox for review, but none is sent. Confirmations and reminders need the email/SMS phase, or staff send them by hand.

## 2. What was built

**Managers (BRSS Admin)**
- **Dashboard.** Today's and this week's pickups, deliveries, supplies and packing visits. A "Needs a person" panel lists unconfirmed visits, unpaid orders with the amount owed, items with no location, new campus-move requests, storage ending within 14 days or overdue, and open issues.
- **Calendar.** A week grid by time window, showing capacity and greying out blocked dates.
- **Orders.** Search, filters and CSV. A new order can be storage, ship to home, ship to Cornell, supplies or packing. The order page covers:
  - editing, closing, cancelling and reopening;
  - booking visits;
  - charges, with automatic storage × term, shipping by zone and weight, peak fee and packing, plus manual fee lines and Recalculate;
  - "record payment" (amount, method, last 4, reference) and refunds;
  - the balance due, item statuses, a timeline and history.
- **Appointments.**
  - Booking enforces blocked dates and minimum notice, and delivery must come after pickup. Managers can "Book anyway".
  - Visits can be confirmed, rescheduled (with an optional late-change fee you can waive), cancelled (with or without the $65 late fee), marked no-show, reopened and edited.
- **Customers, Items and Campus moves.**
  - Customers: list and detail pages.
  - Items: list and detail pages, a bulk location update, and a "missing location" filter.
  - Campus moves: a new simple tracker.
- **Reports** (with CSV): deliveries, referrers, unpaid, reminders, storage ending, paid.
- **Outbox.** A preview of every message the system would have sent.
- **Issues.** Imported error-log rows plus crew reports.
- **Housing import.** Check a spreadsheet first, then save it.
- **Price list.** Products, zip zones and zone rates.
- **Settings.** General settings, peak dates, switches, blocked dates and trucks.

**Crew (BRSS Staff)**
- **Today.** One large card per visit, with tap-to-call.
- **The visit flow,** phone-first:
  1. Add items (box, non-boxed, supplies; weight and size), including a returning customer's earlier items.
  2. Set each item's location (warehouse, section, row, pallet).
  3. Answer the packing question.
  4. See what is due **on this visit only**.
  5. Record the payment and complete the visit, or complete it without payment.
  - Delivery visits can be marked "Delivered", "Customer no-show" or "Truck en route", and the crew can report an issue.
- **Find item.** Look up an item by number to set its location back at the warehouse.
- **What the crew can't see:** other days, settings, exports, reports, price lists or order financials. Every one of those is refused on the server with a 404 or 403, not just hidden.

Screenshots: `docs/screenshots/brss/` (46 pictures at 1440 px and 390 px, all using fake test data).

## 3. Parity summary

`docs/brss/feature-parity.md` lists 136 Salesforce capabilities:

| Built | Built differently | Later phase | Not needed | BLOCKED |
|---|---|---|---|---|
| 90 | 23 | 19 | 4 | **0** |

Every daily manager and crew capability is Built or Built-differently.

**Later-phase (19):**
- **Payments**
  - card payments, saved cards and the $1 authorization;
  - billing-address validation and the test-charge guard;
  - the "awaiting online payment" hold;
  - the Twilio and Stripe credentials.
- **Email and SMS**
  - customer emails (24 kinds);
  - URGENT manager emails;
  - the over-70 lb email;
  - internal shipping and label emails;
  - the daily error digest;
  - editable email wording;
  - scheduled reminder and storage-end jobs;
  - text reminders;
  - per-visit text opt-in.
- **Maps:** Google Maps and route planning.
- **Customer website**
  - public pages and the booking wizard;
  - sign-up and log-in;
  - a customer cancelling their own order;
  - extending storage or shipping stored items home online;
  - the delivery calendar greying out days.

**BLOCKED:** none.

## 4. Migration results

Data was read from production through the read-only Salesforce connector and imported into the local database. Full details are in `docs/brss/migration-report.md`.

| Object | Salesforce | New | Gap explained |
|---|---|---|---|
| Customers | 15,459 users | 15,433 | 26 internal/system logins left out |
| Orders | 18,638 | 18,638 | |
| Appointments | 23,243 | 23,242 | 1 has no type |
| Items | 69,613 | 69,613 | |
| Order ↔ item links | 61,068 | 61,068 | |
| Order lines | 82,772 | 82,772 | |
| Payments | 30,603 | 30,603 | |
| Products / term products | 105 / 16 | 105 / 16 | plus 6 fee products Salesforce didn't have |
| Zip zones / zone weights | 136 / 1,050 | 136 / 1,050 | |
| Blocked dates / trucks | 1,945 / 20 | 1,945 / 20 | |
| FAQ + About / error log | 28 / 742 | 28 / 742 | |

**Checks**
- **Money:** charges match to the cent for every year from 2016 to 2026, **$4,005,806.53** in total.
- **Field-by-field:** 20 random orders, 520 fields, all equal.
- **Recompute:** 10 orders recalculated with the new pricing all match Salesforce.
- **Repeatable:** three import runs gave identical counts.

**Adjusted on import (175 records):**
- 147 visits with no status became Unconfirmed.
- 26 orders have no type.
- 1 NonActivated order became Open.
- 1 product has a $0 price.

**Known gaps** (each explained in the migration report):
- No personal data yet (placeholder names).
- Line paid/unpaid status and line kind are worked out on import rather than copied.
- Lines aren't linked to individual items.
- Insurance per item imported as $0.
- Storage end dates are computed.
- **Your call before cutover:** production has "Charge overdue storage" **ON** since Nov 20. It was migrated **OFF** (decision 18).

## 5. What's left before cutover (in order)

1. **Hosting on AWS.** Review and merge the PR. The push to `main` runs the checks and deploys, which applies migrations `0032`/`0033` (BRSS tables only) to RDS. Take an RDS snapshot first. Then give the BRSS managers and crew their console accounts.
2. **Final data re-sync.** Two commands on your Mac, where the `sf` CLI is signed in to `brss-prod` and AWS is set up (`aws sso login --profile sai`):
   - `npx tsx scripts/brss-import/export.ts`: a full read-only export into `data/brss/sf-export/` (gitignored). It includes names, emails, phones, addresses, NetIDs, notes, and card brand, last 4 and Stripe ids.
   - `sh scripts/aws/import-brss.sh`: takes an RDS snapshot, then loads the export into the website's BRSS data with the guarded importer, and prints counts only. Re-run both at cutover with Salesforce frozen; re-runs update records and never duplicate them.
3. **Stripe payments (built, test mode).** Card payments, saved cards, refunds, late fees and overdue storage on the saved card (docs/brss/payments.md). **Needed:** a Stripe test key and the test webhook's secret in AWS Secrets Manager; going live later needs the owner's approval and a code change.
4. **Emails.** Swap `deliver()` in `services/outbox.ts` for a real sender. Eight message templates exist today (booked, confirmed, moved, cancelled, no-show, reminder, receipt, storage ending); the rest of Salesforce's 24 emails, the reminder schedule and editable wording come in this step. **Needed:** a sender domain or address for BRSS, and an email provider (SES is already on the AWS account). SMS needs a Twilio account.
5. **Customer booking website.** Rebuild the public pages, booking wizard and My Orders on top of the services. **Needed:** content and design sign-off. It is the largest remaining piece; until then customers keep booking on Salesforce, which would make a clean cutover impossible.
6. **Maps.** Add address links and route planning to the crew visit cards. **Needed:** a Google Maps API key (restricted to the console domain).
7. **Manager training.** About an hour each: the dashboard's "Needs a person" panel, booking and rescheduling, recording payments, the Outbox, Settings and the Price list. Crew need about 15 minutes on Today → visit → complete. **Needed:** the screenshots in `docs/screenshots/brss/` and a practice session in sandbox mode.

## 6. How to run locally, and test results

```bash
npm run setup                                  # first time only
npm run db:migrate
npx tsx scripts/brss-import/index.ts           # optional: load real data from data/brss/sf-export (gitignored)
npm run dev                                    # http://localhost:3000, sign in as brss.admin or brss.staff
```

**Warning:** `npm run db:reset` wipes the dev database, including imported BRSS data. Run `npm run db:backup` first.

**Test results (this branch):**

| Suite | Result | Compared with `main` |
|---|---|---|
| Typecheck | clean | |
| Lint | 0 problems | |
| Integration (vitest) | 987 passed, 4 skipped, 0 failed (991) | All 895 non-BRSS tests unchanged. BRSS: 92 tests (was 58). 7 tenant-isolation cases for removed BRSS tables are replaced by cases for the new tables. |
| BRSS rules / services | 73 / 19 passed | |
| End-to-end (Playwright) | 87 passed, 0 failed, 0 flaky (6 BRSS + 81 shared and HHMC) | main: 87/87 (6 old BRSS + the same 81) |
| Installed-app tests (PWA) | 9 passed | unchanged |

**Note:** `tests/integration/permissions.test.ts` fails when run on its own, on untouched `main` too, because it needs HHMC e-sign rows that another test creates. A full run passes. This is listed under shared changes.

## 7. Decisions

- "BRSS Admin" and "BRSS Staff" are the console's existing business admin and staff roles. The crew get three module permissions; everything else is admin-only.
- All BRSS data is in `brss_*` tables. Customers use the shared `customers` table with BRSS business rows, exactly like HHMC.
- Payments are BRSS's own table. Card payments use BRSS's own Stripe adapter (test mode only); the shared payments code, which has a live gateway, is not used.
- Salesforce was read through the read-only connector (the `sf` CLI is on your Mac). No write tool was ever called.
- Imported order totals are copied, not recomputed; the report proves the new pricing gives the same numbers.
- Billable weight uses divisor 139, which is what Salesforce actually charged (its screen said 166).
- Booking rules (blocked dates, minimum notice, delivery after pickup) are enforced on the server, with a manager-only "Book anyway".
- The crew app lives inside the staff app, not the separate field portal, which would need a shared change.
- Business settings have their own BRSS Settings page, so the shared module-settings switch is left alone.
- "Charge overdue storage" was migrated OFF (it is ON in production; your call at cutover).

All 44 decisions: [decision-log.md](decision-log.md).

## 8. Shared-console changes

**Registration change made: none was needed.** `brssModule` was already in the module registry, and the BRSS business and its users (`brss.admin`, `brss.staff`, `brss.newhire`) were already seeded. The module's version and contents changed inside `src/modules/brss/`. The only files outside the module that differ from `main`:

- `db/migrations/0032_*.sql` drops only the old `brss_*` tables.
- `db/migrations/0033_*.sql` creates the new `brss_*` tables.
- `db/migrations/meta/*` (snapshots and `_journal.json`) are generated by drizzle-kit.
- `docs/PERMISSIONS.md` is regenerated, with only BRSS rows changed.
- `public/brss/` is a new folder holding only the BRSS logos.
- `scripts/brss-import/`, `tests/integration/brss-*.test.ts` and `tests/e2e/brss.spec.ts` are BRSS-only.

No HHMC file, shared component, shell, navigation, auth, config, CI or hosting file was changed.

**Shared changes BRSS still needs (not made):**
1. **A field-portal session helper** for server actions, so the crew app could move to the separate field portal (decision 9).
2. **Admin access to module settings** (`adminInApp`), so BRSS settings could use the console's Module settings tab instead of a BRSS page (decision 8).
3. **ActionForm keeps its message after a dialog closes.** Today a success or fee message disappears with the dialog, so staff don't see "$25 late fee added" after a reschedule. BRSS works around it by showing the new line on the order.
4. **Shared test order.** `permissions.test.ts` depends on `hhmc.signature_record` rows created by another test file; it should seed its own.
5. **E2E sign-in timeout.** `helpers.loginAs` uses 30 s, which a cold dev server can exceed; the BRSS spec warms up first.
6. **Importer target.** A sanctioned way to run `scripts/brss-import` against the hosted database for the final sync.
