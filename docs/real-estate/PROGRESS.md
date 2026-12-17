# Real Estate module: progress and checks (night of 2026-12-06)

Every line here is something that was run or seen that night. "Expected" is AppFolio's own figure
(the total rows and status columns of its report exports, or its dashboard); "actual" is what the
app shows on the local database loaded from those exports. Counts and totals only: no names.

## Capture (AppFolio, read-only)

| What | Result |
|---|---|
| Signed in | Already signed in when the work started. No credentials were typed. The session did not expire. |
| Actions used in AppFolio | Page navigation, report "Customize" filters, the column picker, "Export as CSV". Nothing was created, edited, sent or changed. |
| Reports exported | 23 CSV files into `data/appfolio-raw/` (git-ignored): unit directory, property directory, tenant directory (all tenants, all columns), rent roll, itemized rent roll, lease history, lease expirations, renewals, charge detail (2015–2028), receivables activity (2015–2028), delinquency, aged receivables, security deposit funds, work orders (all statuses), vendors, owners, rental applications, guest cards, showings, inspections, unit turns, unit vacancy. |
| Sensitive data | No bank, SSN or card columns exist in these reports. `npm run sare:scrub` dropped 63 columns (income, employer, landlord history, previous addresses, credit score, pets; later birthdates, home addresses, licence plates, insurance policy numbers, portal logins, tenant notes) and redacted 7 cells that matched an SSN or card-number pattern. |
| Screens mapped | Every sidebar section and the key pages; 16 screenshots in `research/appfolio/screens/` (git-ignored). Written up in `research/appfolio/FEATURE_MAP.md`. |
| Not captured | See "Not captured" in MORNING_SUMMARY.md. |

## Import

| Check | Expected | Actual | Result |
|---|---|---|---|
| Units imported | 72 (rent roll "Total 72 Units") | 72 | pass |
| Properties | 3 | 3 | pass |
| Work orders | 946 (AppFolio report total) | 946 | pass |
| Vendors | 40 | 40 | pass |
| Rental applications | 1,107 | 1,107 | pass |
| Showings | 296 | 296 | pass |
| Inspections | 89 | 89 | pass |
| Unit turns | 224 | 224 | pass |
| Charges | 9,100 dated rows in the export (AppFolio's "9,112 results" counts group rows too) | 9,100 | pass |
| Receipts | 6,281 | 6,281 (2 could not be tied to a unit and are kept unassigned) | pass |
| Run the import a second time | same row counts | same row counts, nothing duplicated | pass |
| People and leases | no AppFolio total to compare | 816 people, 337 leases, 898 people-on-leases | recorded |

## `npm run sare:verify` (the app's numbers against AppFolio's totals)

Last run after the final database rebuild: all 15 passed.

| Check | Expected (AppFolio) | Actual (app) | Result |
|---|---|---|---|
| Units | 72 | 72 | pass |
| Occupied units (Current + Notice) | 69 | 69 | pass |
| Vacant units | 3 | 3 | pass |
| Monthly rent roll, all units | $205,625.00 | $205,625.00 | pass |
| Market rent, all units | $228,280.00 | $228,280.00 | pass |
| Deposits on the rent roll | $190,495.00 | $190,495.00 | pass |
| Apartments on notice, nobody signed (Notice-Unrented) | 7 | 7 | pass |
| Apartments on notice, re-rented (Notice-Rented) | 22 | 22 | pass |
| Amount receivable, commercial | $903,738.94 | $903,738.94 | pass |
| Amount receivable, apartments, as AppFolio counts it | $34,020.96 | $34,020.96 | pass |
| Amount receivable, AppFolio report total | $937,759.90 | $937,759.90 | pass |
| Delinquent accounts on the AppFolio report | 15 | 15 | pass |
| Work orders, all time | 946 | 946 | pass |
| Open work orders (not completed or canceled) | 5 | 5 | pass |
| Apartment count on the rent roll | 64 | 64 | pass |

These did not pass first time. What was wrong and how it was fixed:

| Mismatch found | Cause | Fix |
|---|---|---|
| Rent roll $193,100 instead of $205,625; deposits $164,030 instead of $190,495 | People on one occupancy carry different (stale) lease dates, so one lease was split into several | Group by lease from + lease to, take the status from the primary tenant, let the rent roll pick the live lease |
| 27 apartments "open" instead of AppFolio's 7 | 17 apartments end in May with no notice: AppFolio does not call them unrented | Separate "undecided" from "moving out, not re-rented" |
| 23 apartments re-rented instead of 22 | One future tenant has no lease document; AppFolio does not count that as rented | Lease signing state imported; no document = not leased |
| Apartments owed $97,189 instead of $34,020.96 | AppFolio's report covers people it calls current, and counts per person | Balances grouped by who owes; ledger rows linked to the person charged |
| Still $3,450 short | One person entered twice with two spellings; charges landed on the wrong one | Match the name exactly as AppFolio writes it before matching loosely |

## Screens, checked in the browser (signed in as Real Estate Admin, real data)

| Screen | What was checked | Expected | Actual | Result |
|---|---|---|---|---|
| 1 Dashboard | Occupied | 69 of 72 | 69 of 72 | pass |
| 1 Dashboard | Monthly rent roll | $205,625.00 | $205,625.00 | pass |
| 1 Dashboard | Open work orders | 5 (AppFolio dashboard: 4 new + 1 waiting) | 5 | pass |
| 1 Dashboard | Next year: leased / moving out not re-rented / undecided | 40 of 64 (22 new + 18 staying) / 7 / 17 | 40 of 64 / 7 / 17 | pass (22 and 7 match AppFolio; 18 and 17 are this app's split of AppFolio's 35 "Current" apartments) |
| 1 Dashboard | Leases ending in 90 days | 1 (AppFolio: "1 expiring this month") | 1 | pass |
| 2 Properties | Unit rows | 72 | 72 | pass |
| 2 Unit N410 | Loads with current lease (2 residents, 2 co-signers), next year's lease (4 people), 5 earlier leases, work orders, turns | page loads, sections present | as described | pass |
| 3 Residents | People listed | 816 imported | "1–50 of 816" | pass |
| 3 Lease page | Loads with people, deposit, ledger (57 entries on the lease checked) | page loads | loads | pass |
| 4 Rent roll | Total rent / deposits / rows | $205,625.00 / $190,495.00 / 72 | $205,625.00 / $190,495.00 / 72 | pass |
| 4 Delinquency | Residents now / commercial | (sum to AppFolio's figures, see note) / $903,738.94 | $16,862.96 / $903,738.94 | pass |
| 4 Delinquency | The note reconciling to AppFolio | $34,020.96 = $16,862.96 + $17,158.00 (4 people) | exactly that | pass |
| 5 Maintenance | Open / new / waiting / completed / canceled / all | 5 / 4 / 1 / 869 / 72 / 946 | 5 / 4 / 1 / 869 / 72 / 946 | pass |
| 5 Vendors | Rows | 40 | 40 | pass |
| 6 Leasing board | Leased / moving out not re-rented / undecided / new leases / staying | 40 of 64 / 7 / 17 / 22 / 18 | 40 of 64 / 7 / 17 / 22 / 18 | pass |
| 6 Applications | New / decision pending / approved / converting / converted / all | 128 / 205 / 6 / 65 / 703 / 1,107 | 128 / 205 / 6 / 65 / 703 / 1,107 | pass |
| 6 Showings | Coming up | 4 (AppFolio: 4 "Scheduled") | 4 | pass |
| 7 Turnover | Deposits held | $190,495.00 | $190,495.00 | pass |
| 7 Turnover | Apartments moving out / leases moving in | 46 (64 − 18 staying) / 24 future leases | 46 / 24 | pass (no AppFolio figure; consistent with the board) |
| Every page | 21 URLs opened | all load | all 200 after one fix (past showings returned 500: a date comparison; fixed and re-checked) | pass |
| 1 Dashboard vs 7 Turnover | Move-outs this spring | same number on both | 45 on the dashboard, 46 on the board (found in code review: the dashboard used its own query) → fixed, now 46 and 46 | pass after fix |
| 1 Dashboard vs 6 Leasing | Applications in progress | same number on both | 108 vs 404 (the dashboard filtered by move-in date) → fixed, now 404 and 404 | pass after fix |
| Bad addresses | `/leases/not-an-id`, a unit id that does not exist, `?page=1e21` | not found / not found / page 1 | 404 / 404 / 200 | pass |

The whole table above was read again on the final code (commit `8d49948`) with a headless browser signed
in as Real Estate Admin, and every figure was the same.

## Write actions (tried in test mode, on fake data)

| Action | Expected | Actual | Result |
|---|---|---|---|
| Create a work order | Opens the new work order, numbered after the last one | Work order 1004 created (seed had 1001–1003), status New | pass |
| Set it to Completed | Stamps today's date | "Completed: Dec 6, 2026" | pass |
| Add a $150 deposit deduction | "To return" drops by $150 | $1,895.00 → $1,745.00 | pass |

## Roles

| Check | Expected | Actual | Result |
|---|---|---|---|
| Real Estate Staff: dashboard | No money cards | Occupancy, work orders and next-year cards only; no dollar amounts on the page | pass |
| Real Estate Staff: Rent roll, Delinquency, Leasing | Refused | 404 for each; not in the navigation | pass |
| Real Estate Staff: Properties, Maintenance, Turnover | Open, without money | Open; no dollar amounts on the pages | pass |

## Automated checks

| Check | Result |
|---|---|
| `npm run check` on the final code (typecheck, lint, all tests, secret and personal-data scan) | exit 0. 1,074 tests passed, 7 skipped (the skips are not Real Estate tests). Scan clean. |
| Real Estate tests inside that run | 72: lease-year rules 14, import converters 14, import mapping on made-up exports 17, services on the demo building 27. |
| Platform tests that cover every module automatically (registry, tenant isolation, audit, archive guard) | pass with the 13 new tables. |
| End-to-end, on this laptop | `sare.spec.ts` (3 tests: manager reads the dashboard and follows the numbers; unit, lease and a deposit deduction; staff work order and refusals) together with `modules`, `isolation` and `console` specs: 34 passed. |
| End-to-end, full suite on this laptop | Not a valid result. Two attempts: the first was spoiled when another test run reset the shared test database mid-way (my mistake); the second ran while the laptop was idle-throttled and timed out at sign-in across every module, including ones this branch does not touch. The Next.js dev cache also had to be cleared (`rm -rf .next`) after a run was killed part-way. |
| GitHub CI (`Checks` workflow) | Passed on the last two code commits, `9e07cfa` and `8d49948` (the final code): typecheck, lint, secret and personal-data scan, integration tests and the full end-to-end suite all succeeded. The first three pushes failed in CI for the reason in "Problems hit along the way". |
| Importer refactor | The mapping was split into five files after the checks above; its output on the real exports was fingerprinted before and after and is byte-identical. |
| Independent code review | No critical findings. One high (a re-import after a date is corrected in AppFolio would leave a duplicate lease) and eight medium findings: all fixed, most with a test. |
| Independent security review | No critical or high findings. One medium (the import's "local database only" guard could be fooled by a tunnel): fixed. Git holds no tenant data: `git ls-files data research/appfolio` lists only `FEATURE_MAP.md`. |

## Problems hit along the way

| Problem | What happened |
|---|---|
| CI failed on the first three pushes | Two end-to-end tests still expected Real Estate to be a "not built yet" page, and the isolation tests look for a fake customer in every business, which the new demo seed did not create. Tests rewritten for the built module; the seed now adds five fake customers. |
| Migration file regenerated | `0034_sare_real_estate.sql` was regenerated as the tables settled (see DECISIONS RE-27). One regeneration went wrong (the journal pointed at a deleted file); repaired from `origin/main`'s journal. The final file creates 13 `sare_*` tables and touches nothing else. |
| The in-app browser stopped drawing near the end | The last screen check was done with a headless browser instead. Earlier checks, the write actions and the staff view were done in the in-app browser. |


## Resident portal (December 2026)

Built on the branch `sare/tenant-portal`, test mode only, not deployed. What it does, the payment
recommendation and the go-live list are in [TENANT_PORTAL.md](TENANT_PORTAL.md).

| Check | Result |
|---|---|
| All tests | 1,323 passed, 7 skipped. New ones cover sign-in, isolation between residents, payments, autopay, refunds and the managers' side. |
| End-to-end, full suite on this laptop | 105 tests: 104 passed. The other (`modules.spec.ts`) counted an empty alert the framework keeps on every page; the test was corrected and passes. |
| Production build, lint, types, secret and personal-data scan | Pass. |
| Reviews of the code and its security | No critical or high security findings. Money and sign-in findings fixed, most with a test. |
| By hand | Every page on a desktop and a phone size; emailed code, payment, repair with photo, and the managers' answers. |
| Not checked | A real Stripe test account (none exists yet), and real email. |
