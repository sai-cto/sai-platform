# Hired Hands launch review: verification and fixes (December 3, 2026)

An outside review ("Hired Hands launch review") was written against commit `6a790ac`. Each finding
was checked again against `main` at `f1942da` (the production commit that day), reproduced with a
test where possible, then fixed on `claude/tender-goldberg-q7944d`. All data in tests and
screenshots is fake.

Verdicts: **Valid** (reproduced as described), **Partly** (real, but narrower or different than
described), **Already fixed**, **Wrong**.

## Findings

| # | Finding | Verdict | What changed | Evidence |
|---|---|---|---|---|
| 1 | A paid deposit can leave the move unbooked while the customer is told the date is held | **Valid** | The booking result is stored apart from the payment (`hhmc_jobs.booking_status`, `booking_issue`, `booking_checked_at`, migration 0026). The customer page shows "Your move is booked" only when trucks and crew are reserved, otherwise "Your move date is not confirmed yet". Managers see **Paid, needs scheduling** on Today and on the work request, with **Rebook**, **Change date** and **Refund deposit**. | Before: pay succeeded, stage stayed `estimate_sent`, `customer-page.tsx:181` said the date was held, the action said "your move is confirmed". After: `hhmc-launch-review.test.ts` › "two customers race for the last truck…", "a sold-out day…", "delayed webhook on a sold-out day…", "delayed webhook on a free day…", "a day that needs a truck is never confirmed automatically without one…" |
| 2 | The invoice can drop a day or use the wrong labor rate | **Valid** | Hours are entered per job day and per rate (`hhmc_job_days.actual_time`). The invoice has one labor line per day and rate, dated. A past day with no hours blocks the invoice until a manager chooses "bill as estimated" or "nothing to bill". | Before: 2 h @ $100 + 3 h @ $200 billed as 5 h @ $100 = $500; a blank day two gave $200 with no error. After: "2 hours at $100 plus 3 hours at $200 is $800…", "a day with no hours blocks the invoice…", "end to end: per-rate hours, a blank day refused, decided…" |
| 3 | A labor-only (0-truck) day uses up a truck | **Valid** | A 0-truck day gets an appointment with no truck. A day that needs a truck and cannot get one is not confirmed automatically; a booked move that is short a truck shows **Booked · no truck** (red) with a Reschedule action. | Before: a 0-truck day was booked on a truck (fleet of 3). After: "a labor-only day holds no truck…", "a failed reschedule keeps the original booking", `hhmc-job-status.test.ts` › "booked with a truck missing is not shown as plainly booked" |
| 4 | The daily payment check skips a failed day forever | **Valid** | Failed and incomplete days are retried, missed days are backfilled, an unreadable transaction stays open. Today shows **Payment check failed** with **Retry now**, and warns when there has been no clean run recently. Settings › Payment methods lists each day's check. | Before: outage run "failed", next run for the same day "skipped". After: "#4 the payment check retries a failed day, backfills a missed one, flags an unreadable transaction, and says when it is stale" |
| 5 | Checkout can show an unapproved fee or contract | **Partly** | The fee is a legal and finance decision and was **not** changed (see below). A **Live** estimate is now refused while the Terms & Conditions or valuation wording still say PLACEHOLDER; test mode still works. | "#5 a Live estimate on placeholder Terms & Conditions is refused; test mode still works" |
| 6 | An estimate made but not emailed looks Sent | **Valid** | Estimates have a separate delivery status (`hhmc_estimates.delivery_status`). Made with automatic email off, it reads **Prepared** and appears on Today under "Estimate not emailed". Receipts promise an email only when one will be sent. | "#6 made with automatic emails off: Prepared (delivery not_sent), not Sent; on the Today list", `hhmc-job-status.test.ts` › "an estimate prepared but not emailed says so" |
| 7 | A refund outage gives a misleading "try again" | **Valid, worse than described** | The retry the old message asked for sent a **second refund**. Now an unknown result is **Pending verification**; the Refund button is hidden until **Check with Authorize.net** looks the refund up; it is recorded exactly once. | Before: "Nothing was refunded; try again", the retry made 2 refunds at the processor. After: "#7 a refund whose answer is lost is pending verification…", "#7 a refund that did NOT go through is cleared by the check…" |
| 8 | Handoff docs point at Stripe and Vercel/Neon; the deploy runs no tests | **Valid** | `HANDOFF.md`, `README.md` and `aws.md` rewritten for AWS, Authorize.net and Graph; old guides marked retired. New one-page `docs/RELEASE.md`. `.github/workflows/checks.yml` (typecheck, lint, secret scan, integration tests, e2e) gates both deploy jobs. | `deploy-aws.yml` `needs: checks`; the Checks run on the branch |
| — | Public quote form requires "How did you hear about us?" and notes | **Valid** | Both optional; the required fields keep their inline errors. | "public quote form" › "…are optional" |
| — | The website's quote endpoint defaults to Vercel | **Wrong for production** | The AWS deploy rewrites `data-endpoint` to the console's AWS address and fails if it does not (`deploy-aws.yml`, website job). Left as is. | `deploy-aws.yml` lines 115–123 |
| — | Making the invoice marks the move Completed | **Partly** | Making the invoice still completes the move, but from the work request it is now refused until the last move day has come, and hours cannot be entered for a day still to come (QA found a move marked done three weeks early). | "QA: from the work request, no invoice before the move…" |

All tests: `tests/integration/hhmc-launch-review.test.ts`, `tests/integration/hhmc-job-status.test.ts`.

## Test-mode walkthroughs (four testers, Dec 3, 2026)

Four separate test runs, all in test mode with fake data: a full manager move on desktop, the
same on a 375 px phone, the customer page on a phone and on desktop, and a regression and
payment-edge run. Every main flow passed: quote, estimate, sign and pay, booked or "Paid, needs
scheduling" on the last truck and a sold-out day, Rebook refused when still full, refund, hours by
rate ($800 of labor), invoice, charge the saved card.

What they found, and what was done:

| Found | Done |
|---|---|
| A **partial refund** (e.g. $10 goodwill) took a paid move off the calendar and freed its trucks, without telling anyone | Fixed: only a full refund releases the booking. Test: "QA: a partial refund of a booked move keeps it booked…" |
| Hours and an invoice could be entered weeks **before the move**, marking it done | Fixed (above) |
| A lead with a different name and email was **filed under another customer** because the phone matched | Fixed: a phone alone matches only when the email is missing or the last name agrees |
| Trucks set to 0 under Edit did not reach the move day, so a labor-only deposit booked a truck | Fixed. Test: "setting Trucks to 0 under Edit reaches the move days…" |
| After paying, the receipt was **off-screen** (the page stayed at the bottom) | Fixed: the page scrolls to the receipt |
| "Due today $156.00" while the button charged $162.24 (test card, fee included) | Fixed: Due today is what the button charges, with the deposit and fee under it |
| Customer page showed "[PLACEHOLDER – manager to replace]", an internal "No T&C PDF on file" note, an empty "Scope of work" | Hidden from customers |
| Estimate badge said "Estimate sent" and "Sent 3:58 PM" before any email | Now "Estimate prepared" and "Made 3:58 PM" |
| "Gets a receipt" promised when no receipt email goes out | Promised only when one will be sent |
| The sent-email page scrolled sideways on a phone; jump links landed under the sticky banner; Today departures at the bottom on a phone; one row for hours | Fixed |
| Initials boxes with the same label; the pay button unreachable by keyboard | Each box named for its section; the button stays focusable and goes to what is missing |
| The website copy tool (`scripts/hhmc-sync`) failed once payment references existed | Fixed (they are kept, never replaced) |

Left as is (noted for later): a move dated in the past can still be booked; adding a second day
does not add a second truck-day to the estimate; the Performance "work requests" list shows no
amounts; the signature wording says "pressing Sign" while the button reads "Sign and pay deposit"
(legal wording: not changed without review).

## Screens (what the managers will see)

- **Today** is the first HHMC screen: next departures (time, customer, pickup → drop-off, trucks,
  crew, tap-to-call) and **Needs action** (Paid, needs scheduling; failed or bounced email; hours
  not entered; revised calendar invite due; estimate not emailed; refund pending verification;
  payment check failed or stale), each with one button. The old dashboard is the **Performance**
  tab with every drill-down kept.
- **Work request** header: customer and phone, move date and arrival, then three pills that never
  blur (Payment, Booking, Customer notified), then the one next action with its button.
  **Create invoice** is in the header once the move is booked.
- **Calendar** opens in Day view on a phone, with tap-to-call on each move.
- **Customer page**: move date and **Due today** at the top, jump links to the price and the
  signature, an "Initials: 2 of 4 done" line, and after paying: the receipt first, then whether
  the move is actually booked.
- Console polish: larger small text (13 px), clearer table headers and row hover, contrast raised
  to WCAG AA on secondary text, empty states with an icon.

Before and after screenshots (test data, fake names): `docs/screenshots/launch-review/`.

| Screen | Before | After |
|---|---|---|
| First screen, desktop | [before](screenshots/launch-review/before-today-desktop.png) | [after](screenshots/launch-review/after-today-desktop.png) |
| First screen, phone | [before](screenshots/launch-review/before-today-phone.png) | [after](screenshots/launch-review/after-today-phone.png) |
| Work request: paid, not booked | [before](screenshots/launch-review/before-work-request-paid-unbooked.png) | [after](screenshots/launch-review/after-work-request-paid-unbooked.png) |
| Customer pay page, phone | [before](screenshots/launch-review/before-pay-phone.png) | [after](screenshots/launch-review/after-pay-phone.png) |
| Customer after paying (sold-out day), phone | — | [after](screenshots/launch-review/after-paid-phone.png) |
| Calendar, phone | [before](screenshots/launch-review/before-calendar-phone.png) | [after](screenshots/launch-review/after-calendar-phone.png) |

Research applied: total cost and amount due visible before card entry, order summary at the top on
a phone, progress shown through structure, a confirmation that looks different from the review
step (Baymard Institute: <https://baymard.com/blog/mobile-ecommerce-checkout-forms>,
<https://baymard.com/blog/checkout-flow-ux-optimization>, <https://baymard.com/blog/progress-indicator-ui-ux>;
Nielsen Norman Group: <https://www.nngroup.com/articles/mobile-checkout-ux/>). Field-service
dispatch home screens lead with today's jobs and exceptions in one view (ServiceTitan dispatch
board: <https://help.servicetitan.com/v1/docs/use-the-new-daily-and-weekly-dispatch-board.md>;
ServiceNow dispatcher dashboard: <https://www.servicenow.com/docs/r/field-service-management/dispatcher-dashboard.html>).

## The 4% card fee and NYSDOT Case 30181 (not decided here)

**This is a summary for legal and finance, not advice, and nothing was changed in code.**

- New York's credit card surcharge law (General Business Law §518, as amended) took effect
  **February 11, 2024**. A seller may charge more for a credit card only if the **total
  credit-card price** is posted, and the extra may not exceed what the processor charges the
  seller.
- On **February 27, 2024** NYSDOT issued an order in **Case 30181** for household-goods movers. It
  treats surcharge provisions in movers' tariffs as **no longer lawful** and repealed, and asks
  each mover to file a credit card rule in its tariff (NYSDOT's sample is a dual-pricing rule:
  a cash price and a credit-card price, the difference no more than the processing cost).
- HHMC shows the estimate total and a separate "+4% card fee" line. That pattern (a separate
  surcharge line) is what the order addresses. Whether HHMC's 4% is within its actual processing
  cost, whether its tariff on file has a compliant credit card rule, and how the price must be
  displayed are questions for legal and finance.
- Options for them: (a) a dual price (show the card price as the total, cash price as a discount),
  (b) one price for everyone (no fee), or (c) keep the line only if counsel confirms it fits HHMC's
  tariff. The code can do (a) or (b) quickly once decided.

Sources (NYSDOT; dot.ny.gov could not be reached from the build machine, so these were read via
search summaries and should be opened directly):
- Credit Card Surcharge Law implementation, Case 30181 (Feb 27, 2024): <https://www.dot.ny.gov/divisions/operating/osss/repository/Credit%20Card%20Surcharge%20Law%20Implementation%20(2%2027%2024).pdf>
- Household goods tariff (fillable, with the credit card rule): <https://www.dot.ny.gov/divisions/operating/osss/repository/HHG%20-%20Tariff%20Fillable%20(003).pdf>
- Household goods binder, updated Feb 28, 2024: <https://www.dot.ny.gov/divisions/operating/osss/repository/HHG%20Binder-%20Updated%202-28-24.pdf>
- The Movers Guide to Transporting Household Goods in NYS: <https://www.dot.ny.gov/divisions/operating/osss/repository/The%20Movers%20Guide%20to%20Transporting%20Household%20Goods%20in%20NYS.pdf>

## What still blocks a full Movegistics replacement

1. HHMC's approved Terms & Conditions and valuation wording in Settings › Templates (Live
   estimates are refused until then).
2. A decision on the 4% card fee (above).
3. The live Authorize.net key and real customer email (CTO), then one real small charge, refund and
   estimate email to a staff address. "Check with Authorize.net" has only been run against the
   fake processor.
4. The open Movegistics work imported and reconciled, and a short parallel run the managers sign
   off.

## The review's four questions for the managers

1. When do you personally promise a date? If the deposit clears and the requested truck is busy,
   who calls the customer, and by when?
2. Walk through yesterday's crew roster. If a mover drops out at 7 a.m., where does the replacement
   accept, and where are actual hours by person or rate recorded?
3. Show a recent signed move that changed scope. What did the customer approve before the extra
   work, and which document did finance bill against?
4. Which active moves have legacy deposits, missing documents or special pricing? Who approves the
   fee and tariff treatment, and who can clear a refund or a balance discrepancy?
