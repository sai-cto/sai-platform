# Handoff

For whoever takes this project over. Kept up to date at the end of every phase. Last full
rewrite: December 3, 2026 (launch review, `docs/LAUNCH-REVIEW.md`).

## Where it runs and what it talks to

| What | Where | Details |
| --- | --- | --- |
| SAI Console (all businesses, HHMC included) | AWS, ECS Express Mode, `us-east-1` | `docs/aws.md` |
| Database | AWS RDS PostgreSQL 18, private, 7-day point-in-time backups | `docs/aws.md`, `docs/backups.md` |
| Uploaded files (signed estimates, Terms PDF) | S3 bucket, private, versioned | `docs/aws.md` |
| Hired Hands website | S3 + CloudFront; its quote form posts to the console | `docs/aws.md`, `hiredhands-site/` |
| HHMC card payments | **Authorize.net** (Accept.js hosted form, saved cards, webhook, daily payment check) | `docs/hhmc-payments.md` |
| HHMC customer email | **Microsoft 365 / Graph** `sendMail` as hiredhands@studentagencies.com | `docs/hhmc-emails.md` |
| Staff sign-in | Microsoft 365 (Entra) | `docs/aws.md` |
| Scheduler (automatic emails, payment check) | EventBridge → `/api/cron/scheduled` every 15 minutes | `docs/aws.md` |
| Deploys | GitHub Actions on every push to `main`: checks first (`checks.yml`, also run on every other branch), then AWS | `.github/workflows/deploy-aws.yml` |

The current production release, its migration level and provider modes: `docs/RELEASE.md`.

## What only the CTO switches

- **Authorize.net live key.** Live mode uses the sandbox until the CTO sets `AUTHORIZENET_LIVE=true`
  with the three live keys (`docs/hhmc-payments.md`, "Going live"). No one else changes keys.
- **Real customer emails.** Graph permissions and the switch from the test inbox to customers are
  the CTO's (`docs/hhmc-emails.md`).

## Deploy gate

`main` deploys only when the `checks` job passes: typecheck, lint, secret and personal-data scan,
every integration test (`npm test`, against a real PostgreSQL in Docker, with the fake
Authorize.net and the fake mail channel) and the end-to-end browser suite
(`npx playwright test`). A red check means nothing is deployed; production keeps the last good
version. The installable-app suite (`npm run test:e2e:pwa`, a production build) is run by hand
before changes to the service worker.

## Known gaps

| Gap | Detail | What it takes to close |
|---|---|---|
| HHMC Terms & Conditions are placeholder | Since Dec 3, 2026 a Live estimate is **refused** while the terms (or valuation wording) still say PLACEHOLDER. Test mode still works. | A manager pastes HHMC's approved wording in Settings › Templates. Legal must approve it. |
| The 4% credit card fee | New York's surcharge law and NYSDOT's Feb 2024 order for household-goods movers (Case 30181) affect how a card fee may be shown and charged. Summary in `docs/LAUNCH-REVIEW.md`. | A legal and finance decision. Not made in code. |
| Refund verification against the real Authorize.net | "Pending verification" and "Check with Authorize.net" are tested against the fake Authorize.net. | Try one lost-answer refund check in the sandbox before relying on it. |
| BRSS runs on invented prices and unconfirmed rules | The price list, zones and rates are made up. | "Before going live" in `src/modules/brss/README.md`. |
| BRSS card form | BRSS still uses the test cards; it has no real card form. | Reuse the Authorize.net hosted form HHMC uses. |
| Only customers (and HHMC's Movegistics history) can be imported | The import tool needs an `import` block per entity. | Add one when another business's export format is known. |
| No signed-in customer or field portal | HHMC customers use signed links (`/l/<token>`). | Decide how customers would sign in, if ever. |
| Session housekeeping | Sessions end after 12 hours; expired rows are not deleted. | A scheduled clean-up job. |
| Orphaned file bytes | A crash between writing a file and committing its row could leave bytes with no row. | A periodic sweep of the bucket against the `files` table. |

## Before HHMC fully replaces Movegistics

1. Live Authorize.net key switched on (CTO), then one real small charge and refund.
2. Real customer emails approved (CTO), then one estimate emailed to a staff address.
3. HHMC's approved Terms & Conditions in Settings › Templates (Live estimates are blocked until then).
4. A decision on the 4% card fee (legal and finance).
5. The open Movegistics work imported (`scripts/aws/import-movegistics.sh`), and the managers'
   go-ahead after a week of parallel running.

## Upgrading notes

- **Next.js:** "Cache Components" is off (DECISIONS R-8). Next.js says it becomes the only mode
  in the next major version. When upgrading, read `node_modules/next/dist/docs/01-app/02-guides/migrating-to-cache-components.md`.
- **Drizzle:** pinned to the stable 0.45 line. Upgrade only once 1.0 is final, and re-run every test.
- Versions are pinned exactly in `package.json`. Upgrade one dependency at a time.
- **Migrations are additive.** Never drop a column or table that holds data or payment history;
  add, backfill, and stop reading the old one.

## Things only a person can do

- Switch Authorize.net to the live key; approve real customer emails (CTO).
- Approve HHMC's Terms & Conditions wording and decide the card fee (legal, finance).
- Review the items marked **NEEDS JAI REVIEW** in `docs/DECISIONS.md`.
- Sit down with a BRSS manager over `src/modules/brss/OPEN_QUESTIONS.md`.
- Supply the real BRSS price list, zip zones and shipping rates.
