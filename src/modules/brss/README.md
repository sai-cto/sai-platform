# BRSS: Big Red Shipping & Storage

The console module that replaces BRSS's Salesforce org for managers (BRSS Admin) and crew
(BRSS Staff). Docs: `docs/brss/` (feature parity, decision log, migration report, build report,
screenshots).

## Who sees what

| Role | Console role | Sees |
|---|---|---|
| BRSS Admin | `business_admin` | Everything, in the console's staff app: dashboard, calendar, orders, appointments (and who is on each), customers, items, campus moves, reports and CSV, emails, issues, housing import, price list, settings. |
| BRSS Staff | `business_staff` (default grants) | The crew app only, `/field/brss` (its own sign-in): today's visits they are on, the visit flow, "Find item", and their visits coming up. Only what is due on the visit; no settings, exports, reports, or other people's visits. docs/brss/field-crew.md. |

Every page and every service checks the permission on the server (`permissions.ts`); the crew
permissions (`brss.crew.use`, `brss.items.read`, `brss.items.write`) are switched on for new staff.

## Layout

- `schema.ts`: the `brss_*` tables (BRSS-only; customers use the shared `customers` table plus `brss_customer_profiles`).
- `rules.ts`: every pricing and business rule as pure functions (tested in `tests/integration/brss-rules.test.ts`).
- `services/`: the only code that reads or writes data. `pricing.ts` adds automatic lines (storage × term, shipping, peak fee, packing); `orders.ts` records payments taken another way; `payments.ts` takes card payments through Stripe (test mode, docs/brss/payments.md); `crew.ts` is the visit flow (crew: only visits they are on, on the day); `crew-assignments.ts` is who is on each visit; `outbox.ts` is the one place messages go (saved, never sent).
- `actions.ts`: server actions for the forms. `pages/`: the screens. `manifest.ts`: routes, nav, search, CSV exports, widgets.
- `scripts/brss-import/` (repo root): the Salesforce importer and the migration report generator.

## Later-phase seams (nothing real is called)

- **Payments**: card payments, saved cards and refunds through Stripe in test mode, on Test mode data only (`services/payments.ts`, `payments/`; docs/brss/payments.md). On live data `recordPaymentInScope` records a payment taken another way.
- **Email and SMS**: `deliver()` in `services/outbox.ts` saves the message with status `logged`; the Outbox page previews it.
- **Maps**: addresses are plain text.

## Run

```bash
npx tsx scripts/brss-import/export.ts      # on the Mac: full read-only export with the sf CLI (brss-prod)
sh scripts/aws/import-brss.sh             # load it into the website's database (snapshot first)
npx tsx scripts/brss-import/index.ts      # import data/brss/sf-export (gitignored) into the local DB
npx tsx scripts/brss-import/report.ts     # rewrite docs/brss/migration-report.md
npx vitest run tests/integration/brss-rules.test.ts tests/integration/brss-services.test.ts
npx playwright test tests/e2e/brss.spec.ts --trace off
```
