# The BRSS customer website

A copy of bigredboxes.com that runs on the console instead of Salesforce: the same pages, wording,
prices, pictures and rules, on desktop and phone. What a customer does there (accounts, orders,
appointments, payments, questions, campus move requests) goes straight into the BRSS module, where
managers and crew work it as usual. Salesforce is not involved.

It runs at its own address and nowhere else. Until the CTO switches it, it works on the console's
**Test mode** data with pretend cards, and search engines are told to stay away.

## For managers

| On the website | In the console (BRSS) |
| --- | --- |
| Create an account, change details or email | Customers |
| Book storage or shipping, order supplies or packing | Orders ("Placed online") with their appointments |
| Reschedule or cancel a visit, pay a late fee | The appointment, and a paid line on the order |
| Extend storage, book the delivery, ship stored items, "I don't need my items" | The order; the last two also email the managers |
| Contact form | Messages |
| "Request a move" (Services) | Campus moves |

An order appears only once its card has gone through. While a bank has not answered, the customer is
told to wait; the order is finished or taken away by itself within about half an hour.

**Customers from Salesforce** are already in the console. Salesforce never gives passwords out, so
each sets a new one once: Log in › Forgot your password? › the link emailed to the address on their
record. Their orders are there as soon as they are in.

## Switching it on for real

Do these in order, on a quiet day. `scripts/aws/…` run from a copy of this repository that has
`.env.aws`, signed in with `aws sso login --profile sai`. Salesforce and bigredboxes.com keep
working until step 7.

1. **Try it in Test mode.** For Stripe's own test cards instead of the pretend card: put BRSS's
   Stripe *test* key and webhook in place (docs/brss/payments.md), then
   `scripts/aws/brss-site.sh set BRSS_STRIPE_PUBLISHABLE_KEY=pk_test_…`.
2. **Email.** Set up the brss@ mailbox (docs/brss/emails.md, steps 1 to 6). Without it nobody can
   sign up or reset a password on the live site.
3. **Live Stripe.** In Stripe's *live* mode make a restricted key (the same permissions as the test
   one) and a webhook to `https://<console address>/api/public/hooks/brss/card-events-live` with the
   events in docs/brss/payments.md. Then:
   `scripts/aws/stack.sh`, `scripts/aws/set-secret.sh brss-stripe-live-secret-key`,
   `scripts/aws/set-secret.sh brss-stripe-live-webhook-secret`, and
   `scripts/aws/brss-site.sh set BRSS_STRIPE_LIVE_PUBLISHABLE_KEY=pk_live_…`.
4. **The domain's certificate.** `scripts/aws/brss-site.sh domain www.bigredboxes.com` prints one
   record to add at GoDaddy; run it again until it says STEP 2. Nothing visible changes.
5. **Stop new orders in Salesforce and bring the data over one last time**: the export and
   `scripts/aws/import-brss.sh` (docs/brss/migration-report.md). Anything booked in Salesforce after
   this is not in the console.
6. **Live data and live money.**
   `scripts/aws/brss-site.sh set BRSS_SITE_ENVIRONMENT=live`,
   `scripts/aws/brss-site.sh set BRSS_PAYMENTS_LIVE=true`,
   `scripts/aws/brss-site.sh set BRSS_MAIL_CUSTOMERS=on`, then once
   `scripts/aws/console-service.sh <running image tag>` so the new secrets are passed. A manager
   switches on Settings › "Email customers (Live)".
7. **Move the domain.** At GoDaddy change the CNAME of `www` to the address the script printed in
   step 4 (write down the old value), and run that command again. `bigredboxes.com` without www
   already forwards to www at GoDaddy.
8. **Analytics**, if wanted: `scripts/aws/brss-site.sh set BRSS_SITE_ANALYTICS=on`.

**Going back:** change the `www` CNAME back to the old value. Orders placed on the new site stay in
the console.

Each switch on its own: without 6 the site never shows real customers; without `BRSS_PAYMENTS_LIVE`
it takes no card on live data (and so no order); without `BRSS_MAIL_CUSTOMERS` and the managers'
switch, every email goes to the test inbox.

## What is different from bigredboxes.com

- Card numbers are typed in Stripe's own fields, so the expiry is one field, not two, and the number
  never reaches our server (it used to pass through Salesforce). The card is checked by Stripe
  instead of with a $1 authorization.
- With a saved card chosen, the billing address is hidden (it was shown greyed out).
- The page where an emailed password link opens has the site's own look (it was Salesforce's).
- New, already built in Salesforce but not switched on there: the storage price calculator (Pricing),
  the storage estimate at checkout, and the campus move form (Services).
- Two guards Salesforce did not have: an extension is refused while the first storage term is still
  unpaid, and a price that changed after the page was opened is never charged without being shown.
- A ship-home zip code must look like one (5 digits, or ZIP+4): the price depends on it.
- Texts (Twilio) are not sent from the console yet.

## How it works

`src/proxy.ts` sends every request for the site's host (`CUSTOMER_SITE_URL`) to `src/app/site`, and
refuses `/site/…` on every other host (`src/core/sites/site-host.ts`). The core finds the module that
declares `customerSite` and hands the request over (`src/core/sites/customer-site.ts`). On AWS the
address is CloudFront in front of the same console (`infra/aws/brss-site.yaml`).

`src/modules/brss/site/`:

| File | What |
| --- | --- |
| `handle.ts` | Addresses, cookies, security headers, limits per address |
| `content/*.html` | The wording of the public pages. Change the words there |
| `layout.ts`, `html.ts`, `forms.ts` | The two page templates; HTML with everything escaped; the form pieces |
| `accounts.ts`, `crypto.ts`, `account-pages.ts` | Sign-up, log-in, passwords, User Settings |
| `booking.ts`, `small-orders.ts`, `wizard.ts`, `ordering.ts` | The order forms |
| `payment-form.ts`, `checkout.ts` | The card form; prepare, charge, then finish or undo |
| `my-orders.ts`, `order-details.ts`, `order-changes.ts`, `receipts.ts`, `edit-appointment.ts` | My Orders and what can be done there |
| `public-forms.ts`, `estimates.ts` | Contact, campus move, calculator |

In `public/brss/site/`, `app/` holds the old site's jQuery, widgets and styles unchanged;
`customer.js` and `forms.js` are ours. Browsers keep these files for an hour.

A customer's context has the role `customer_link` and only the permissions listed in the manifest.
It can read any BRSS row, so **every query in `site/` must be narrowed to `me.customer.id`**
(`ownOrders()` in `my-orders.ts`).

Locally: put `CUSTOMER_SITE_URL=http://brss.localhost:3000` in `.env.local`, run `npm run dev` and
open that address. Codes and password links are on the Emails page in Test mode.

Tests: `tests/integration/brss-site.test.ts` (through the front door, pretend cards) and
`tests/e2e/brss-site.spec.ts` (a browser, both sides).
