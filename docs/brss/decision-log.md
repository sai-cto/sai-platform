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
| 9 | The crew app is part of the staff app (phone-first pages), not the console's separate "field portal". | The field portal needs a shared session helper for its actions; listed in the report as a shared change for later. |
| 10 | Kept the table and export names `brss_orders` / `brss_order_items` (and entity keys `brss.order`, `brss.order_item`) and their archive rules. | A shared test (`tests/integration/archive-guard.test.ts`) imports them; shared tests must pass unchanged. |
