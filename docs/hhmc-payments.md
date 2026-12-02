# HHMC card payments (Authorize.net)

Hired Hands takes card payments through **Authorize.net**, the merchant account it already uses
(Movegistics charges cards through the same account). Stripe is no longer used: its code, settings
and keys are gone; payments taken through Stripe earlier stay on record, read-only.

The console has two Authorize.net accounts and never mixes them:

| Console mode | Authorize.net account | Real money? |
| --- | --- | --- |
| Test mode (sandbox) | Authorize.net **sandbox** (apitest.authorize.net) | Never |
| Live mode, today (pilot) | Authorize.net **sandbox** | No |
| Live mode, after the CTO switches it on | Hired Hands' **real** account | Yes |

Switching live mode to the real account needs the CTO's written approval (see "Going live").

## What the customer does (one page)

**Estimate link:** the move details and the estimate, the full Terms & Conditions, then one card:

1. Tick "I agree to sign electronically" (the consent text can be opened and read).
2. Type initials on each required clause: the valuation choice, the Terms & Conditions, and the
   moving booklets (links to the NYSDOT and FMCSA booklets).
3. Type their full name under the signature statement.
4. Choose credit or debit card, enter the billing name and address, then **Enter card**: the card
   number is typed into Authorize.net's own secure form, never into ours.
5. The total is shown (deposit = 20% of the estimate, plus 4% on credit cards only), then one
   button: **Sign and pay deposit**.

The estimate is signed, the deposit charged, the card saved with Authorize.net (a customer
profile), and the work request becomes **Confirmed** and goes on the calendar. The page then
shows the receipt and a link to the **signed copy** (the estimate with the signature certificate).
If the card is declined, the estimate stays signed and the page asks for another card.

**Invoice link:** the invoice, then **Pay** with the card on file or a new card.

Both pages are built for a phone first (checked at 375px and 1440px wide).

## What managers do

- After the move: enter the hours, **Create invoice**, **Send invoice**.
- **Charge remaining balance** (work request or invoice page): a dialog shows the amount and the
  card; the saved card is charged; the invoice shows Paid and the customer gets a receipt. If it is
  declined, the reason is shown, a note is left and **Send payment link** lets the customer pay.
- **Refund** (managers, with a reason), under Payments:
  - **Before the day's batch settles** (usually that night) a payment can only be cancelled in full:
    it is **voided** and the customer is never charged. A partial amount is refused with an explanation.
  - **After it settles** it is **refunded** to the same card, in full or in part.
- Cash, check and Shopify payments are still recorded by hand.

Every transaction sent to Authorize.net carries our numbers: the **invoice number** field is
`<work request>/<estimate or invoice>` (for example `J-000123/E-000456`), the description names the
business and the payment and ends with a reference (`[ref …]`). Authorize.net does not return
custom fields when a transaction is read later, so the reference points at a row in the console
(`payment_references`, written before the charge) holding the business, mode, work request,
estimate or invoice, customer, fee and card type. Charges without our reference (Movegistics, the
Authorize.net website) are ignored by the console.

## Card fee

- Setting: **Settings › Business settings › Credit card fee (%)** (4 by default).
- Added to **credit** cards only. Authorize.net does not say whether a card is credit or debit, so
  the customer chooses on the page; the choice is stored with the payment and the card.
- Shown before paying, on the receipt and on the invoice.
- **Legal risk, before going live:** NYSDOT's 27 Feb 2024 policy treats credit-card surcharges in
  New York movers' tariffs as not allowed, and NY General Business Law §518 limits any card
  surcharge. See `docs/legal/esignature-compliance.md`. A lawyer must confirm before real customers
  pay the fee; the setting can be turned off at any time.

## Webhook and daily check

- **Webhook:** `https://<console address>/api/authorizenet/webhook`. Events: payment
  authcapture/capture/priorAuthCapture created, fraud approved/declined, void created, refund
  created. Each notification is checked against the Signature Key (`X-ANET-Signature`, HMAC-SHA512)
  and recorded once (`payment_provider_events`); repeats are acknowledged and ignored. The
  notification is only a pointer: the console reads the transaction back from Authorize.net.
- **Daily reconciliation** (scheduled task "payment reconciliation", every morning for the day
  before): every transaction Authorize.net settled is compared with our payments. Mismatches
  (missing here, missing there, amount, status, refund not recorded) are listed under
  **Data › Payment methods › Daily payment check** and emailed to the managers.

## What is stored

Never a card number or a security code. Our database keeps: cardholder name, billing address, card
brand, last 4 digits, expiry, credit or debit, and the Authorize.net customer profile id and payment
profile id (`hhmc_payment_methods`).

- Everyone on a work request sees one line: "Card on file: Visa •••• 1111".
- Managers see **Data › Payment methods**. Details stay hidden until **Show payment details**;
  every look is in the Activity log with who and when.

## Sandbox test cards

Any future expiry date, any 3-digit code.

| Card | What it does |
| --- | --- |
| 4111 1111 1111 1111 | Visa, approved |
| 5424 0000 0000 0015 | Mastercard, approved |
| 3700 0000 0000 002 | American Express, approved |
| Any approved card with billing ZIP **46282** | Declined |

## Set-up (tech team)

| What | Where |
| --- | --- |
| Sandbox API Login ID, Transaction Key, Signature Key | Secrets Manager `sai/console/authorizenet-sandbox-{api-login-id,transaction-key,signature-key}` |
| Live API Login ID, Transaction Key, Signature Key (only after approval) | Secrets Manager `sai/console/authorizenet-live-{api-login-id,transaction-key,signature-key}` |
| Public Client Key (for the card form) | Not stored: read from Authorize.net with the API keys |
| Webhook endpoint | Authorize.net › Account › Webhooks, pointing at `/api/authorizenet/webhook` |

`scripts/aws/set-secret.sh <name>` stores a value (read from the keyboard, checked for the right
shape). Then `scripts/aws/console-service.sh <image tag>` restarts the console with
`PAYMENT_PROVIDER=authorizenet` once the three sandbox secrets exist. The task role may read
`sai/console/authorizenet-*` (`infra/aws/console.yaml`).

Code: `src/core/payments/authorizenet-api.ts` (keys, the one request function),
`authorizenet-gateway.ts` (every call to Authorize.net), `authorizenet-provider.ts`, `webhook.ts`,
`reconcile.ts`; `src/modules/hhmc/services/card-payments.ts`, `services/esign.ts`,
`pages/sign-and-pay.tsx`, `pages/customer-page.tsx`. Tests: `tests/integration/hhmc-authorizenet.test.ts`
(against a stand-in for Authorize.net, `anet-fake.ts`). Decisions: `docs/DECISIONS.md` (ANET-1 to ANET-11).

## Going live (needs the CTO's written approval)

1. The lawyer's answers in `docs/legal/esignature-compliance.md`, the card fee first.
2. Generate live keys in the real account (Movegistics uses the same account: generating a new
   Transaction Key can stop Movegistics until it gets the new key; coordinate first, or create a
   separate API user if the account allows it).
3. Store them with `set-secret.sh authorizenet-live-…`, add the live webhook, set
   `AUTHORIZENET_LIVE=true` in `.env.aws`, run `console-service.sh`.
4. One real move end to end by a manager (deposit, balance, a small refund), then check the
   Authorize.net website and the daily check the next morning.
