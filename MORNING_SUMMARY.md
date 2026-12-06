# Real Estate module: morning summary (written 2026-12-06, overnight)

## Where it is

- **Code:** branch `real-estate-module`, pushed to GitHub. Not merged, not deployed. The checkout is
  `~/Documents/SAI/sai-platform-real-estate` (a git worktree beside the main one, which was left on
  its own branch untouched).
- **Demo:** runs on this laptop on the real AppFolio data. Start it with the three commands at the
  top of `docs/real-estate/DEMO.md`, then open http://localhost:3460 and sign in as Sol SARE-Admin.
- **Read first:** `docs/real-estate/DEMO.md` (10-minute script), then
  `docs/real-estate/QUESTIONS_FOR_MANAGERS.md` (22 questions).

## What is done

1. **AppFolio mapped and exported, read-only.** 23 report exports in `data/appfolio-raw/` and 16
   screenshots in `research/appfolio/screens/`, both git-ignored. Nothing was changed in AppFolio and
   no credentials were typed (it was already signed in; the session never expired).
2. **The module** (`src/modules/sare`, 13 tables, one migration, Real Estate tables only):
   Dashboard · Properties → units → unit · Residents and leases (roommates, co-signers) · Rent roll,
   delinquency and a ledger on every lease (view only) · Maintenance (create, assign, complete) and
   vendors · Leasing (vacancy board for next year, applications, showings) · Turnover (move-outs,
   move-ins, deposits and deposit deductions).
3. **Import and check scripts:** `npm run sare:import` (safe to run again, local database only) and
   `npm run sare:verify`.
4. **Roles:** Real Estate Admin sees everything; Real Estate Staff see properties, residents, leases
   and maintenance, with no money and no leasing. New test user: Sasha SARE-Staff.
5. **Documents:** `research/appfolio/FEATURE_MAP.md`, and in `docs/real-estate/`: `SPEC.md`,
   `FEATURE_PARITY.md`, `DECISIONS.md` (29 decisions), `PROGRESS.md`, `DEMO.md`,
   `QUESTIONS_FOR_MANAGERS.md`.

## What is verified

- **15 of the app's numbers equal AppFolio's own report totals, to the cent** (`npm run sare:verify`):
  72 units, 69 occupied, $205,625.00 rent roll, $228,280.00 market rent, $190,495.00 deposits, 22
  apartments re-rented and 7 not, $903,738.94 and $34,020.96 receivable, 946 work orders, 5 open.
- **Every screen opened in the browser on the real data** and its headline numbers read off and
  compared (table in `docs/real-estate/PROGRESS.md`).
- **Write actions tried in test mode:** new work order, complete it, deposit deduction.
- **The limited staff role tried in the browser:** no money, three pages refused.
- **Automated checks on the final code:** `npm run check` passed on this laptop (typecheck, lint,
  1,074 tests, secret and personal-data scan). 72 of those tests are new Real Estate tests, plus 3
  end-to-end tests. GitHub CI passed on the final code
  (commit `8d49948`), including the full end-to-end suite. The first three pushes failed in CI
  (tests that still expected the old "not built yet" page); that is fixed.
- **Independent code review and security review** of the branch: no critical findings; one high
  (a re-import could leave a duplicate lease) and the medium ones were fixed, with tests.

## What the data showed that you should know before Monday

- **The year is June to May** (63 of 64 apartment leases). Leasing for next June happens in August
  to October.
- **Next year (2027–28) today:** 40 of 64 apartments leased (22 new leases, 18 staying). 7 are
  moving out with nobody signed. **17 are "undecided"**: the lease ends May 31, no notice, no
  renewal. AppFolio has no screen for that list.
- **AppFolio's delinquency figure is misleading.** It says the apartments owe $34,020.96. Half
  ($17,158.00) belongs to 4 people whose leases ended in 2022–2024 and were never closed out, so
  they still count as "current". Residents today owe $16,862.96 on 6 leases. Former residents owe
  $64,969.18 in all.
- **Commercial tenants owe $903,738.94 on paper**, several of them SAI's own businesses. Ask Finance
  whether that is real.
- **Late fees almost stopped in 2026** (3, against about 50 a year before).
- **Maintenance is done in-house and barely assigned in the system:** 6 of 946 work orders ever had
  a vendor. Three "new" work orders are 8 to 28 months old.
- **Rent sits on one resident per lease**; roommates show $0. Whether roommates split rent is the
  biggest open design question.

## What is not verified

- **The full end-to-end suite did not complete cleanly on this laptop.** One run was spoiled by my
  own mistake (another test run reset the shared test database mid-way); the next ran while the
  laptop was idle-throttled and timed out at sign-in in every module. A 34-test subset (Real
  Estate, modules, isolation, console) passed locally, and the whole suite passed in GitHub CI.
- **Nobody who knows the building has looked at it.** The numbers match AppFolio; whether the
  screens match how the managers work is Monday's question.
- **The demo was checked at 1440 px wide only.** Not on a phone.

## What is not done

- **Payments, monthly billing, emails and texts, Maps:** left out on purpose, as the brief says.
  Ledgers are view-only copies of AppFolio's. Because 99% of units pay online, AppFolio cannot be
  switched off until payments and monthly billing exist.
- **No editing of properties, units, people or leases in the app yet** (only through the console's
  generic Data tab). The demo is read-mostly: the write actions are work orders, application
  status and deposit deductions.
- **Guest cards (1,845 prospects)** were exported but not imported: no screen uses them yet.
- **Lease documents, e-signing, renewals workflow, inspection checklists and photos, resident
  portal, CSV export from the lists:** not built. Listed in `FEATURE_PARITY.md`.
- **Not captured from AppFolio:** lease PDFs and attachments, letter templates, text and email
  history, inspection photos and answers, the per-tenant Tenant Ledger report (it only runs for one
  tenant at a time; ledgers were rebuilt from Charge Detail and Receivables Activity instead),
  accounting (general ledger, bank accounts, payables, journal entries), AppFolio's settings pages
  (late-fee policy, lease templates, user roles).
- **The lease grouping is inferred.** AppFolio's exports have no occupancy id, so a lease is "the
  people on a unit with the same lease dates". It reproduces AppFolio's totals, but a final migration
  should use AppFolio's API or a data export with ids. Co-signer → resident links are inferred for
  those not named in an application (365 of 388 linked).

## What you must do yourself

1. **Before the demo:** run the three commands in `docs/real-estate/DEMO.md`. (I left the demo
   server running on port 3460 when I finished; if http://localhost:3460 answers, it is still up.) The local database is
   a Docker container named `sai-re-db` (port 55460) that I created for this branch so it would not
   disturb the shared `sai-platform-db`; `.env.local` in the new checkout points at it.
2. **Decide who may see the demo.** It shows real tenants' names, contact details and balances.
3. **Real tenant data is on this laptop** in `data/appfolio-raw/` and in the `sai-re-db` database
   (and 16 screenshots in `research/appfolio/screens/`). None of it is in git. Delete or keep it
   deliberately; to remove the database: `docker rm -f sai-re-db && docker volume rm sai_re_pgdata`.
4. **`docs/BRIEF.md` and `docs/DECISIONS.md` (P3-3, P5-0) still say "do not build Real Estate".**
   I did not edit those platform documents. This branch's `docs/real-estate/DECISIONS.md` (RE-2)
   records that you asked for the build. Update the brief if you want it to match.
5. **Review before merging.** Shared files this branch touches outside the module: `.gitignore`,
   `package.json` (three scripts), `src/seed/users.ts` (one test user), `tests/integration/helpers.ts`
   and `tests/e2e/helpers.ts` (user constants), `tests/integration/modules.test.ts` and
   `tests/e2e/modules.spec.ts` (the "Real Estate is a placeholder" expectations),
   `docs/PERMISSIONS.md` (regenerated). No HHMC or BRSS code or table was changed.
6. **AppFolio is still signed in** in the Chrome tab I used. Close it or sign out when you like.
