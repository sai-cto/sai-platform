# SAI Platform

One proprietary software platform for Student Agencies Inc. (SAI) and its nine student-run businesses.

- **SAI Console** — a single web app where the tech team sees, manages, tests and changes every business's software.
- **Shared core** — login, users, roles, customers, payments, scheduling, notifications, files, the activity log and analytics.
- **Business modules** — one per business, built on the core, with each business's data kept strictly separate.

**Where things stand right now:** see [`docs/PROGRESS.md`](docs/PROGRESS.md). **In production:** [`docs/RELEASE.md`](docs/RELEASE.md).

**Hosting:** AWS (`docs/aws.md`), deployed automatically from `main` once the checks pass. Hired Hands takes cards through Authorize.net and emails customers through Microsoft 365 (Graph).

## Set up (about 10 minutes)

You need [Node.js 22 or newer](https://nodejs.org) and [Docker Desktop](https://www.docker.com/products/docker-desktop/) (running).

```bash
git clone https://github.com/sai-cto/sai-platform.git
cd sai-platform
npm install
npm run setup
npm run dev
```

Then open <http://localhost:3000>.

`npm run setup` does everything else: it creates `.env.local` with local-only passwords, starts PostgreSQL in Docker, creates the database, and fills it with the businesses (10 at the moment), fake test users for every role and fake demo data. It is safe to run again.

## Signing in

Locally you sign in with **dev login**: the login page lists fake test users, one or more per role. Click one.

| Role | Sign in as | What you should see |
|---|---|---|
| Super admin | `cto@sai.example` | Everything |
| Tech team | `tech@sai.example` | Everything except permanent delete and platform settings |
| Executive | `ceo@sai.example` | Read-only view of every business |
| Business admin | `brss.admin@sai.example` (one per business: `hhmc.admin@…`, `sare.admin@…` …) | Their own business only |
| HHMC general manager | `hhmc.admin@sai.example` | Hired Hands: open **Hired Hands Moving Company → App** for leads, jobs, schedule, invoices |
| Business staff | `brss.staff@sai.example` | Their own business, limited permissions |
| SAI Labs staff | `labs.staff@sai.example` | SAI Labs: clients, estate, monitors and the Vault; no money until granted |
| Staff with nothing granted | `brss.newhire@sai.example` | Almost nothing — shows what "limited" means |
| Two businesses | `multi@sai.example` | Admin of Tutoring, staff of Bigger Beds |

Dev login only exists when `AUTH_DEV_LOGIN=true` and the app is not running in production mode. Microsoft 365 and Google Workspace sign-in are built but switched off until someone fills in their settings in `.env.local` (see `.env.example`).

## Everyday commands

| Command | What it does |
|---|---|
| `npm run dev` | Start the app at <http://localhost:3000> |
| `npm run check` | Typecheck, lint, integration tests and secret scan — run before every commit (the deploy runs these and the browser tests, and refuses to deploy if any fail) |
| `npm test` | Integration tests (need the database running) |
| `npm run test:e2e` | Browser tests (first time: `npx playwright install chromium`) |
| `npm run db:up` / `npm run db:down` | Start / stop the local database |
| `npm run db:generate` | Create a migration after changing a `schema.ts` file |
| `npm run db:migrate` | Apply migrations to the dev and test databases |
| `npm run db:reset` | Wipe the local dev database and re-seed it |
| `npm run db:backup` | Back up the local database to `backups/` (git-ignored). Do this before anything risky once real data is loaded; `npm run db:reset` does it by itself when the database holds imported Movegistics data |
| `npm run db:restore -- backups/<file>.dump --yes` | Replace the local database with a backup, in one transaction (the current data is backed up first). Stop `npm run dev` first; run `npm run db:migrate` afterwards if the backup is older than the code |
| `npm run pwa:icons` | Redraw the installed app's icons (`public/pwa/`) from the SAI monogram |
| `npm run docs:permissions` | Regenerate `docs/PERMISSIONS.md` after changing permissions |
| `npm run test:e2e:demo` | Browser tests of the hosted demo, locally (production build in demo mode) |
| `npm run hhmc:import` | Hired Hands only, local only: import Movegistics' exports into the local live data and reconcile (see `docs/hhmc-analysis/PLAN.md`, Phase 5C) |
| `npm run hhmc:import:real` | Hired Hands, local only: put Movegistics' seven list exports in `data/movegistics/` (git-ignored) and run this. Loads them into the local database's HHMC **live** data (the first run replaces the fake demo moves), re-runnable after every fresh export without duplicates, and prints the reconciliation (full report in `data/movegistics-reports/`). Optional: `data/movegistics/refund-amounts.csv` ("Payment ID","Refunded Amount") for partial refunds the export has no amount for |
| `npm run hhmc:import:pilot -- --confirm-host <host>` | Hired Hands: the same exports into a hosted database after a backup of it. On AWS use `scripts/aws/import-movegistics.sh` (docs/aws.md) |
| `npm run hhmc:perf` | Hired Hands: how long each screen takes to load its data from the local database (median of 5), flagging anything over 500 ms. Fake full-scale data for it: `npx tsx scripts/hhmc-import/generate-fake-exports.ts --out <dir> --scale 2`, then `npm run hhmc:import -- --dir <dir> --clear-live-demo` |
| `npm run hhmc:automations` | Send Hired Hands' due automatic emails (no scheduler yet) |
| `npm run demo:seed` | Hosted demo only: wipe and re-seed the demo database (see `docs/DEPLOY-DEMO.md`) |
| `npm run secret-scan` | Check that no credential is about to be committed |

## Rules for this repository

- **Never commit credentials, API keys or real customer data.** Secrets live in `.env.local` (git-ignored). `.env.example` lists variable *names* only.
- Run `npm run check` before every commit.
- Seed and sandbox data is fake. Keep it that way.
- Work on a branch named `phase-<n>/<topic>` (`docs/BRANCHES.md`); `main` only moves by merging a finished, reviewed branch, and the branch is then deleted.

## Documentation

| File | Read it when |
|---|---|
| [`docs/PROGRESS.md`](docs/PROGRESS.md) | You want to know what exists and what is next |
| [`docs/CODE-MAP.md`](docs/CODE-MAP.md) | You want to see one part's code (Console, BRSS, Hired Hands, Real Estate …) |
| [`docs/BRANCHES.md`](docs/BRANCHES.md) | You start new work: branch names by phase (`phase-5/…`), deleted after merge |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | You are about to change code |
| [`docs/MODULE_GUIDE.md`](docs/MODULE_GUIDE.md) | You are building or changing a business module |
| [`docs/PERMISSIONS.md`](docs/PERMISSIONS.md) | You need to know who can do what |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | You wonder why something is the way it is |
| [`docs/HANDOFF.md`](docs/HANDOFF.md) | You are taking over the project |
| [`docs/pwa.md`](docs/pwa.md) | You are changing the installable app: the service worker, what it may store, the manifest, install, updates |
| [`docs/aws.md`](docs/aws.md) | You deploy, change hosting settings or secrets (AWS: ECS, RDS, S3, CloudFront; deploys from `main`) |
| [`docs/RELEASE.md`](docs/RELEASE.md) | You want to know what is in production: commit, migration level, payment and email modes |
| [`docs/hhmc-payments.md`](docs/hhmc-payments.md) | You touch HHMC card payments (Authorize.net) |
| [`docs/hhmc-emails.md`](docs/hhmc-emails.md) | You touch HHMC customer email (Microsoft 365 / Graph) |
| [`docs/LAUNCH-REVIEW.md`](docs/LAUNCH-REVIEW.md) | You want the Dec 2026 launch review: each finding, what changed, the evidence |
| [`src/modules/hhmc/README.md`](src/modules/hhmc/README.md) | You are working on Hired Hands (rules with sources) |
| [`src/modules/brss/README.md`](src/modules/brss/README.md) | You are working on the BRSS module (the first real one) |
| [`docs/brss-analysis/`](docs/brss-analysis/) | You want to know how the old BRSS Salesforce system behaves |
