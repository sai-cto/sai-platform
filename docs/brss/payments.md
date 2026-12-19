# BRSS card payments (Stripe, test mode)

BRSS takes card payments through Stripe. For now this runs in **Stripe's test mode on BRSS's test
data (the console's Test mode) only**. On live data no card is charged until the CTO switches it on
(see "Going live"); until then the office and crew record payments taken another way, as before.

## What it does

| Salesforce today | Here |
| --- | --- |
| The office types the card into the order page (KI-4: the card number passed through our server) | **Charge card** on the order opens Stripe's own payment page. The customer, or the office with them on the phone, types the card there. Card numbers never reach our server. |
| Crew charge the card at the visit | The visit's payment step: **Charge card and complete** charges the saved card at once, or opens Stripe's page for a new card. Crew can do this only for a visit they may open (today's visits). |
| Saved cards (de-duplicated by fingerprint) | A card is saved when the customer agrees ("Save a new card…" on Stripe's page), or with **Save a card** on the customer's page, which checks the card without charging it. Stripe keeps the card; we keep its brand, last 4, expiry and Stripe's reference. Saved cards are listed on the customer's page and can be removed (also at Stripe). |
| $1 authorization at booking | Saving a card through Stripe checks it the same way, without the $1 hold. |
| Refunds | **Refund** on a card payment refunds it at Stripe, up to what is left. A payment taken in Salesforce (imported) or recorded by hand is only recorded, as before. A refund made in Stripe's dashboard shows here through the webhook. |
| Late reschedule, cancellation and no-show fees charged to the saved card | The same, when **Settings → Charge late fees to the saved card** is on (off by default). Without a card, or if it is refused, the fee stays unpaid on the order. |
| Overdue storage: a quarter of what was paid, plus tax, charged monthly after the grace period | The same, when **Settings → Charge for overdue storage** is on (off by default). Without a card, or if it is refused, the fee stays unpaid and an issue is raised for the managers. |
| Records saved before the card was charged (KI-3) | Charges are marked paid only after Stripe confirms the payment. A payment Stripe has not answered stays "waiting" and is never charged twice. |
| CVC, zip and address checks | Done by Stripe on its page (Stripe's Radar rules in the dashboard). |

Each charge is an "attempt" with its own key, sent to Stripe as an idempotency key, so a double
click, a retry or a lost answer never charges twice. A scheduled task (`brss.card-catch-up`, every
15 minutes with the other tasks) asks Stripe about any attempt nobody heard back about, and gives
up on Stripe pages left open for two hours. The webhook is only a nudge to ask Stripe again.

Disputes (chargebacks) raise an issue for the managers; answer them in Stripe's dashboard.

## What Jai needs to do

1. **Make a Stripe test key.** In the Stripe dashboard (BRSS's account), switch to **Test mode**,
   then Developers → API keys. A restricted key (`rk_test_…`) is best, with write access to
   Checkout Sessions, Customers, Payment Intents, Payment Methods, Refunds and Setup Intents, and
   read access to the rest. The secret test key (`sk_test_…`) also works.
2. **Put the key in AWS Secrets Manager** (never in the repository or the database):
   `scripts/aws/set-secret.sh brss-stripe-test-secret-key`. It reads the key from your keyboard
   and refuses anything that is not a test key. On your own computer, put it in `.env.local` as
   `BRSS_STRIPE_SECRET_KEY` instead.
3. **Add the test webhook.** Stripe dashboard (Test mode) → Developers → Webhooks → Add endpoint:
   `https://<console address>/api/public/hooks/brss/card-events`, with these events:
   `checkout.session.completed`, `checkout.session.expired`,
   `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`,
   `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`,
   `charge.refunded`, `charge.dispute.created`.
   Then save its signing secret: `scripts/aws/set-secret.sh brss-stripe-test-webhook-secret`
   (`BRSS_STRIPE_WEBHOOK_SECRET` locally). Without the webhook, payments still settle when the
   customer comes back from Stripe's page, or at the next catch-up run.
4. **Redeploy** (`scripts/aws/console-service.sh <image tag>`): the script passes both secrets and
   sets `BRSS_CARD_PROCESSOR=stripe` once the key exists. The IAM policy in
   `infra/aws/console.yaml` already lets the app read `sai/console/brss-stripe-test-*`.
5. **Run the database migration** `0043_brss_card_payments` (new tables only; nothing existing
   changes), as for any deploy. Not run on the hosted database without your yes.
6. **Let crew into Test mode** to practise: People and access → the crew member → "Use test mode".

Without a key, the console in production shows "Card payments are not set up yet". On a
developer's computer and in automated tests a simulator is used instead (pretend money, no
network, `BRSS_CARD_PROCESSOR=simulator`).

## Going live (later, with the owner's approval)

Live data has its own key, webhook and switch, so a test key can never touch it and a live key can
never be used on test data. All three are needed (`src/modules/brss/payments/index.ts`):
`BRSS_PAYMENTS_LIVE=true`, the secret `brss-stripe-live-secret-key` (a live key; a test key is
refused) and the secret `brss-stripe-live-webhook-secret` for the webhook
`https://<console address>/api/public/hooks/brss/card-events-live`. The steps, with the customer
website's, are in docs/brss/customer-site.md "Switching it on for real".

## Where the code is

- `src/modules/brss/payments/`: the Stripe adapter (`stripe.ts`), the simulator, and the rule for
  where cards may run (`index.ts`).
- `src/modules/brss/services/payments.ts`: attempts, settling, saved cards, refunds, fees, overdue
  storage, the catch-up task and webhook events.
- The webhook: a public intake with `webhook` in `manifest.ts`, served by the shared
  `src/app/api/public/hooks/[business]/[hook]/route.ts` (Stripe's signature checked first).
- Tables: `brss_card_customers`, `brss_saved_cards`, `brss_card_attempts`, `brss_card_events`;
  `brss_payments.provider` marks payments taken through a processor.
- Tests: `tests/integration/brss-card-payments.test.ts` (fake Stripe client, no network),
  `src/modules/brss/payments/stripe.test.ts`, and the Test mode card test in `tests/e2e/brss.spec.ts`.
