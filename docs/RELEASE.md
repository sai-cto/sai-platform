# Release in production

One page: what runs at the console's AWS address right now. Update it with every release.

## This release: launch-review fixes (December 3, 2026)

| | |
| --- | --- |
| Production commit | The commit on `main` that last changed this file: `git log -1 --format='%h %s' origin/main -- docs/RELEASE.md`. The matching green run is under Actions › *Deploy to AWS*. |
| Previous production commit | `f1942da` (Dec 3, 2026, migration level 0025) |
| Migration level | **0026** `db/migrations/0026_hhmc_booking_time_delivery.sql`: additive only (new columns on `hhmc_jobs`, `hhmc_job_days`, `hhmc_estimates`; a backfill of booking and delivery state). Nothing dropped, no data or payment history removed. Applied by the container on start (`scripts/aws/start.sh`). |
| Deploy gate | `.github/workflows/checks.yml`: typecheck, lint, secret scan, integration tests, end-to-end tests. Deploy jobs `needs: checks`; the same checks run on every branch push. |
| Address | <https://sa-c95d7b62b8154ff2a92f661e2c28a8a2.ecs.us-east-1.on.aws> (health: `/api/health`) |

## Provider modes

| Provider | Test mode | Live mode today | Who changes it |
| --- | --- | --- | --- |
| Authorize.net (HHMC cards) | Sandbox account, never real money | **Sandbox** until `AUTHORIZENET_LIVE=true` and the three live keys are set (`scripts/aws/console-service.sh`) | CTO only |
| Microsoft 365 / Graph (HHMC customer email) | Sent to the test inbox only | As configured in `HHMC_MAIL_*`; real customers only once the CTO approves | CTO only |
| Automatic customer emails | Off by default (Settings) | Off by default: a manager presses Send | Managers (Settings), after CTO approval of real email |
| Staff sign-in | Microsoft 365 (Entra) | Microsoft 365 (Entra) | Tech team |
| Scheduler | EventBridge every 15 minutes | Same | Tech team |

## What changed for the managers

- **Today** is the first screen: the next departures (time, pickup, trucks, crew, tap-to-call) and
  the things that need a person, each with one button. The old dashboard is the **Performance** tab.
- A work request shows **Payment**, **Booking** and **Customer notified** separately, and the next
  thing to do. A paid deposit whose move could not be booked is **Paid, needs scheduling** (Today
  and the work request), with Rebook and Refund.
- Hours are entered **by day and by rate**; the invoice follows them. A day with no hours waits for
  a decision (bill as estimated, or nothing).
- A labor-only day (0 trucks) never takes a truck.
- An estimate made but not emailed reads **Prepared**, not Sent.
- A refund whose answer was lost reads **Pending verification** until **Check with Authorize.net**.
- The daily payment check retries failed days, catches up missed ones, and Today warns when
  payments have not been verified recently.
- **A Live estimate cannot be issued while the Terms & Conditions are still placeholder.**
- Customers see the move date and the amount due at the top; after paying, the receipt, then
  whether the move is actually booked.
- Website quote form: "How did you hear about us?" and the notes are optional.

Details and evidence: `docs/LAUNCH-REVIEW.md`.
