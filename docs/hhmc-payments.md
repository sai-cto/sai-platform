# HHMC card payments (Stripe, TEST mode)

Hired Hands takes card payments through SAI's Stripe account. Today it runs in Stripe's **test
mode** only: no real card is charged, and the code refuses live keys.

Money goes from the customer to Stripe to SAI's bank. The console only tells Stripe what to charge.

## What happens

1. The customer opens their estimate link, signs, and pays the **deposit (20% of the estimate)** in
   Stripe's card form. The form shows the amount, the card fee and the total before the Pay button.
2. The card is saved with Stripe. The work request becomes **Confirmed** and is on the calendar.
3. After the move: enter the hours, **Create invoice**, **Send invoice**.
4. A manager presses **Charge remaining balance** (work request or invoice page). A dialog shows
   the amount; the saved card is charged; the invoice shows Paid and the customer gets a receipt.
5. If the card is declined, the reason is shown, the invoice stays open, a note is left on the work
   request, the manager is emailed, and **Send payment link** lets the customer pay with another card.
6. **Refund** (managers) is under Payments on the work request or invoice: all or part, with a reason.

Cash, check and Shopify payments are still recorded by hand, exactly as before.

## Card fee

- Setting: **Settings › Business settings › Credit card fee (%)** (4 by default).
- Added to **credit** cards only. Debit, prepaid, cash and check pay no fee.
- Shown before paying, on the receipt, on the invoice and on the printed invoice.
- **Before going live:** New York's surcharge rules need a legal check (the posted credit-card
  price, and the fee not exceeding what SAI is charged).

## Test cards

Any future expiry date, any 3-digit code, any ZIP.

| Card | What it does |
| --- | --- |
| 4242 4242 4242 4242 | Credit card, succeeds (the 4% fee applies) |
| 4000 0566 5566 5556 | Debit card, succeeds (no fee) |
| 4000 0000 0000 0002 | Declined |
| 4000 0000 0000 9995 | Declined: insufficient funds |
| 4000 0027 6000 3184 | Asks for the bank's approval (3-D Secure) every time; "Charge remaining balance" later fails with it |
| 4000 0000 0000 0259 | Succeeds, then the bank opens a dispute |

## What is stored

Never a card number or a security code: those are typed into Stripe's own fields and go straight
to Stripe. Our database keeps the cardholder name, billing address, card brand, last 4 digits,
expiry month and year, and Stripe's customer and payment-method ids (`hhmc_payment_methods`).

- Everyone on a work request sees one line: "Card on file: Visa •••• 4242".
- Managers see **Data › Payment methods**. Details appear after **Show payment details**; each
  look is in the Activity log with who and when.

## Set-up (tech team)

| What | Where |
| --- | --- |
| Stripe secret key (`sk_test_…`) | Secrets Manager `sai/console/stripe-secret-key` |
| Stripe publishable key (`pk_test_…`) | Secrets Manager `sai/console/stripe-publishable-key` |
| Webhook signing secret (`whsec_…`) | Secrets Manager `sai/console/stripe-webhook-secret` |
| Webhook endpoint (Stripe dashboard, test mode) | `https://<console address>/api/stripe/webhook` |
| Webhook events | `payment_intent.succeeded`, `payment_intent.payment_failed`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed` |

`scripts/aws/set-secret.sh <name>` stores a value (it refuses anything but a test key), then
`scripts/aws/console-service.sh <image tag>` restarts the console with `PAYMENT_PROVIDER=stripe`.
Every charge and refund sent to Stripe carries metadata: business, job, estimate or invoice, customer.

Code: `src/core/payments/stripe-gateway.ts` (every call to Stripe), `src/core/payments/webhook.ts`,
`src/modules/hhmc/services/card-payments.ts`, `src/modules/hhmc/pages/stripe-card-form.tsx`.
Decisions: `docs/DECISIONS.md` (PAY-1 to PAY-9).

## Before going live

1. Written approval from the CTO, then live keys and a live webhook (a deliberate code change:
   the test-key checks).
2. The legal check on the card fee (above).
3. Tap to Pay / in-person payments: agree with the managers how those are taken and recorded, so
   a move is not charged twice.
4. Stripe account: business details, bank account and payout schedule checked by the CTO.
5. Real customer emails: receipts go out only to allow-listed addresses during the pilot.
