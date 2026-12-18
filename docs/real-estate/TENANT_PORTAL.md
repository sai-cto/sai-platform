# The resident portal

Residents pay rent, ask for repairs, read their lease and write to the office. It is part of the
Real Estate module: same app, same database, same ledger the managers already use. Built December
2026. **Test mode only:** no live payment account exists, and only made-up residents can sign in.

## See it

```bash
npm run portal:demo
```

Needs Docker running. Residents: http://localhost:3200/resident. Managers:
http://localhost:3200/console/sare/sandbox/app (sign in as Sol SARE-Admin), then "Resident portal".
`npm run portal:demo -- --reset` starts over with fresh data. It uses a database of its own, never
the one with imported tenant data.

The five made-up residents, and the password they share, are in
`src/modules/sare/portal/demo-people.ts`. On this machine the sign-in page also lists them with an
"Open" button. A code sent by email is printed in the terminal, because test mode never sends email.

To play the bank: pay from a bank account as a resident, then as a manager open the payment under
Resident portal > Online payments and press "The payment clears" or "The bank returns it".

## On the console

Managers use the console they already have; residents get an address of their own in front of it.
One app, one database, one release.

- **Managers:** console.studentagencies.com > Real Estate > Test mode > Resident portal > Who can
  sign in. "Open portal" next to a made-up resident opens the portal as that person, in a new tab.
  The link works once, for two minutes, and only in test mode. What they do there shows up in the
  same Real Estate pages. If test mode is empty, "Fill test mode" on that page fills it.
- **Residents:** a random AWS address (`sh scripts/aws/resident-portal.sh` makes it and prints it)
  that serves the portal and nothing else. `portal.thestudentagenciesbuilding.com` replaces it once
  the managers are happy.
- **Test and live apart:** both share one set of Business settings, so test mode ignores the portal's
  two switches: there it is always open, with pretend payments. Real residents get in only when the
  server has `RESIDENT_PORTAL_ENVIRONMENT=live` and a manager has opened the portal in Settings.
  Until then nobody real can sign in or is notified or emailed, whatever the switch says.

## What residents can do

| Area | What works |
| --- | --- |
| Home | Balance, next payment and date, recent payments, open repairs, news, renewal offer, quick links, lease facts |
| Payments | Pay what is due, the next rent or any amount; bank account, debit or credit card; the fee and total before paying; autopay with a chosen day and an optional limit; history, receipts and a statement as PDF; saved accounts |
| Roommates | With rent shares set on the lease, everyone sees and pays their own part. Without them the lease owes one amount together. A co-signer sees what the person they signed for owes |
| Maintenance | Category, urgency, description, up to 5 photos or PDFs, whether we may come in, progress, messages about the request, cancelling. Private to the sender unless they share it with roommates |
| Lease and documents | Signed lease, building policies, move-in and move-out guides, statements, answering a renewal offer |
| Messages | Conversations with the office, building news, a bell with read and unread, email for each kind (can be switched off) |
| Profile | Phone, emergency contacts, email choices, password, signed-in devices, saved accounts |

## What managers get

Everything appears in the Real Estate pages they already use.

| When | Where it shows |
| --- | --- |
| A resident asks for a repair | Maintenance, as an ordinary work order, with photos, entry permission and the conversation; an email to the office address in Settings |
| A manager changes a work order | The resident's request, a notification and an email |
| A charge is posted | The resident's balance, at once |
| A bank payment is sent | "On its way": counted, but not on the ledger until it clears |
| A payment clears, is returned or refunded | The lease's ledger, and the resident's history |
| A check or cash arrives | Lease page, "Record a payment"; it can be reversed |
| News or a document is published | Only the residents it is for: everyone, a building, or one lease |
| A renewal is offered | Lease page; the resident's answer comes back there |
| A resident's email or phone changes | Resident page, "Contact details". The email is the sign-in |

## How it is built

- **Code:** `src/modules/sare/portal/` (services, pages, processors; `app.tsx` lists the pages).
  `src/app/resident/` and `src/app/api/resident-payments/webhook/` only pass requests on to it,
  through the module's manifest, so the shared app names no business. Manager pages: `src/modules/sare/pages/portal-*.tsx`.
- **Database:** migration `0041_sare_resident_portal.sql` adds tables for accounts, sign-in codes,
  sessions, saved accounts, payments and what each one paid, autopay, processor events,
  conversations, announcements, documents, emergency contacts, notices and renewal offers, plus a
  few columns on work orders. Charges, leases, people and work orders stay in their existing tables.
- **Residents are not console users.** They have their own accounts and sessions, matched to people
  on leases by email. Each request loads that person's leases again, so someone taken off a lease
  loses access at once.
- **Isolation:** every portal service takes the signed-in resident and limits its queries to their
  leases. An id that belongs to someone else is "not found". Row-level security keeps businesses,
  and test and live data, apart underneath.
- **Money:** all changes to one lease's money happen one at a time (a lock per lease). Oldest
  charges are paid first and money paid ahead waits for the next charge, as in AppFolio.
- **Never charged twice:** one key per payment form, per autopay and month, and per processor
  charge. If the processor does not answer, the daily job looks the charge up there by our own
  number, and sends it again only if it never arrived. Webhook events are stored by
  id and applied once, after the signature and the amount are checked.
- **Autopay** pays what is due once a month, from the chosen day (1st to 5th) up to the 10th. After
  that it waits for the next month, and it stops when the lease ends, so a late or move-out charge
  is never taken unannounced.
- **Signing in:** a six-digit code by email (ten minutes, five tries), or a password of their own.
  An email two different people share opens nothing until the office gives each their own.
- **No account numbers here:** residents type them on Stripe's page. We keep a token, the bank's or
  card's name and the last four digits.
- **Daily job:** autopay, reminders and checking open payments run with the existing scheduler.

## Payments: what we recommend

**Stripe, with an account of its own for Student Agencies Properties, Inc.** Rent is paid out
straight to the rent bank account; SAI never holds it in between. Prices checked December 2026.

| | Bank payment (ACH) | Card | Settles | Autopay | Bank check | Fit |
| --- | --- | --- | --- | --- | --- | --- |
| **Stripe** | 0.8%, at most $5 | 2.9% + 30¢ | about 4 business days (2 for 1.2%) | yes | Financial Connections, $1.50 an account | Best: cheap for rent, one integration, good test mode. Built |
| Authorize.net (used by Hired Hands) | 0.75%, no maximum | 2.9% + 30¢ | up to 7 days | yes | none included | About $75 on a $9,800 payment where Stripe costs $5. $25 a month |
| Plaid | Auth only checks an account; Transfer is by contract | no | by contract | yes | its core product | Not needed: Stripe's check does it. One more contract and bill |
| Dwolla | by quote | no | 1 to 4 days | yes | through a partner | No cards, so a second processor would be needed |

On the last 12 months in AppFolio (742 bank payments worth $1.70M, 371 card payments worth $808k):

| | Stripe | Authorize.net |
| --- | --- | --- |
| Bank payments, a year | about $3,700 | about $12,700 |
| Card payments, a year | about $23,500 | about $23,500 |

Cards are the real cost. The portal passes a credit card's cost on to the resident who chooses it,
at most 3%, shown before they pay. Bank payments are free and debit cards never carry a fee. With
that, SAI pays roughly the bank payments, plus debit cards. Other Stripe costs: $4 for a failed bank
payment, $15 for a disputed one.

- **Failed payments:** the resident is told why and the amount is due again. Autopay pauses.
- **Refunds:** from the payment's page, in full or part, back to the same account.
- **Disputes:** bank payments can be disputed for about 60 days. The money leaves the balance and
  the ledger shows it.
- **Reconciliation:** each payment has our number and Stripe's reference, and each payout is matched
  to its payments and ticked off against the bank statement ("Matching the bank" below).
- **Rules:** card numbers never reach us, which keeps the card-security paperwork to the shortest
  form. Bank-debit rules want account checks and proof of permission: the portal records both.
- **Card fee: ask a lawyer first.** New York limits how a fee is shown, card brands want about 30
  days' notice, and neither allows more than the card costs. It is one switch to turn off.

Sources: [Stripe prices](https://stripe.com/pricing),
[Stripe ACH](https://docs.stripe.com/payments/ach-direct-debit),
[Authorize.net prices](https://www.authorize.net/sign-up/pricing.html),
[Plaid Transfer](https://plaid.com/docs/transfer/), [Dwolla prices](https://www.dwolla.com/pricing),
[Nacha rule on account checks](https://www.nacha.org/rules/supplementing-fraud-detection-standards-web-debits),
[New York law on card fees](https://www.nysenate.gov/legislation/laws/GBS/518).

## Where it should live

| | `portal.thestudentagenciesbuilding.com` | `thestudentagenciesbuilding.com/portal` | A separate app |
| --- | --- | --- | --- |
| Works with the website as it is | Yes: the website only needs a button | No: the website is on a site builder (Duda) that cannot pass one path to our server | Yes |
| Sign-in | Cookies stay on the portal's own address | Shared address with the website's scripts | Same as the first |
| DNS and SSL | Two records; free certificate | Moving the whole website behind our own proxy | Two records; free certificate |
| Hosting | The running console app plus CloudFront: estimated under $2 a month more | Same, plus the proxy | Estimated $18 a month more for a second server, or $41 with its own load balancer (`docs/aws.md` prices) |
| Upkeep | One app, one release | One app, and the website's uptime becomes ours | Two apps and releases |

**Recommended: the subdomain.** The code for it is in place: with `RESIDENT_PORTAL_URL` set, that
address serves the portal and nothing else, the way customer links already have their own address.
The console stays invisible there.

## Going live: checklist

Nothing here has been done. Each step that touches production needs the CTO's yes.

**First, without payments** (repairs, messages, documents)
1. Managers try it in test mode and approve it.
2. Make a certificate, add the name to the portal's CloudFront address
   (`infra/aws/resident-portal.yaml`), and add two DNS records for `portal`.
3. Set `RESIDENT_PORTAL_URL` to the new address and `RESIDENT_PORTAL_ENVIRONMENT=live`. Leave
   `RESIDENT_PORTAL_DEMO` unset.
4. Connect the Real Estate mailbox, then allow email to residents (`EMAIL.md`). Sign-in codes depend
   on it.
5. In Settings: office email, phone and after-hours number. Then open the portal.
6. Fix missing and shared emails ("Who can sign in" > "No email" and "Shared email"), then upload
   leases and house rules.
7. Try it with a few residents, then add the button to the website and tell everyone.

**Then, payments.** The code is ready and switched off. All five lines on **Resident portal > Payouts**
(Live) must say Done before a cent can be charged; taking any one away stops new charges at once.
Payments already sent, refunds and returns keep being followed.

1. Stripe account approved, bank account verified, lawyer's answer on the card fee. In Stripe, set
   payouts to **automatic, daily**: only those say which payments are in them.
2. Try it with Stripe's test keys first. Make a webhook in Stripe's test mode to the console's
   `/api/resident-payments/webhook`, for the events `payment_intent.succeeded`,
   `payment_intent.payment_failed` and `charge.dispute.funds_withdrawn`, then:

   ```bash
   scripts/aws/set-secret.sh rent-stripe-secret-key
   ```
   ```bash
   scripts/aws/set-secret.sh rent-stripe-webhook-secret
   ```

   After the next deploy, test mode uses Stripe's test banks and cards instead of the pretend ones.
3. The same with the live key and a live webhook: `rent-stripe-live-secret-key` and
   `rent-stripe-live-webhook-secret`. The script refuses a key of the wrong kind. They charge nothing.
4. With the CTO's yes, add `RENT_PAYMENTS_LIVE=true` to `.env.aws` and deploy. Then a manager turns on
   "Let residents pay online" in Settings.
5. Pay $1 from a staff bank account and a staff card; check the ledger, the payout and a refund.
6. Pick a month to switch, with AppFolio payments closed the same day so nobody pays twice
   (Billing > Switch from AppFolio).

### Matching the bank

Stripe pays out once a day, as one deposit less its fees. **Resident portal > Payouts** reads those
every day, and:

- matches each line to a payment in the portal, and checks that the lines add up to the deposit;
- says what needs a look: a payment that is not ours, a refund made at Stripe instead of here, a
  payment the bank took back, a payout that failed;
- lists payments that cleared more than a week ago and are in no payout.

The page says when Stripe was last read, and what went wrong if a check failed.

A manager then finds the deposit on the bank statement and ticks it off with the bank's day and
amount. If that differs, it is kept and flagged. Nothing on this page moves money or changes a lease.
There is no connection to the bank itself: the statement is read by a person.

In test mode, "Make a pretend payout" pays out everything that has cleared, with made-up fees.

## What we need from people

**CFO**
- Yes or no to Stripe, and who owns the account at SAI.
- The legal entity that receives rent, its EIN, address, and formation details.
- The people Stripe must verify: someone who controls the company (name, birth date, home address,
  last four SSN digits or ID), typed by them on Stripe's page, never sent to us.
- The bank account for payouts, and a bank letter or statement. If it is a trust account, the bank's
  yes to payouts and to returned payments being taken back out.
- Whether deposits may be paid online. They must be kept apart from rent; the portal takes none now.
- Who pays card costs: the resident (after the lawyer's yes) or SAI.
- How payouts should reach the books, and who matches them each month.

**Real estate managers**
- Do roommates pay separately? If so, each person's share.
- Whether payments may be partial, and whether residents who are very late must call first.
- Who answers messages, how fast, and the after-hours number.
- House rules, move-in and move-out guides, and signed leases as PDFs.
- Missing or wrong resident emails, and one of their own for people who share one.
- Wording of rent reminders, and whether co-signers get them.

**Whoever runs the website and its DNS**
- Two DNS records and a "Tenant portal" button.

## Not done yet

- Switching on: live payments, email to residents, and the public address. The code is ready; each
  needs an account or mailbox and the CTO's yes.
- Signing a lease inside the portal. Residents read the signed copy; signing works as it does now.
- Text messages. Notifications are in the portal and by email.
- Documents from AppFolio are not imported: managers upload them.
- Stripe's path is tested against a stand-in, not a Stripe account, because no test keys exist yet.
- Late fees follow New York's limits as we read them (one per lease, from the 7th, at most $50 or 5%
  of the rent). A lawyer should confirm before automatic late fees are switched on.
