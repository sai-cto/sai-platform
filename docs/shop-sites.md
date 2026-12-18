# The websites of Cornell Bigger Beds and Big Red Mailroom

Copies of cornellbeds.com and bigredmailroom.com that run on the console. What a student orders there
is at once in the console's **Test mode**: a bed to deliver, or a package to expect. The real sites
and their Shopify stores are not touched and keep taking the real orders.

| | Cornell Bigger Beds | Big Red Mailroom |
| --- | --- | --- |
| Site | `src/modules/cbb/site/` | `src/modules/brm/site/` |
| Wording | `site/content/*.html` | `site/content/*.html` |
| Look | `public/shop/cbb/` | `public/shop/brm/` |
| Products and prices | `site/products.ts` and `public/shop/cbb/home.js` | `site/products.ts` and `site/content/home.html` |

Cart, checkout, orders and messages are shared: `src/modules/_shared/storefront/`. A test checks that
the prices on the home pages are the ones the checkout uses.

## What it does not do yet

- **No payment.** The checkout says so and asks for no card, so orders are only ever saved in Test
  mode (`SHOP_ENVIRONMENT` in `src/core/sites/shop-site.ts`). Taking real orders needs a card
  processor, refunds, confirmation emails and then that one switch.
- **No emails.** The thank-you page shows the order; "Log in" finds it again by email and number.
- Search engines are told to stay away while it is a copy.

## On AWS

`scripts/aws/shop-sites.sh` (signed in: `aws sso login --profile sai`, after the code is live) makes
two CloudFront addresses in front of the console and puts them in its `SHOP_SITES` setting. Each
address shows its shop and nothing of the console (`src/core/sites/shop-host.ts`).
`scripts/aws/shop-sites.sh off` takes the sites away again.

On this computer: `SHOP_SITES="cbb=http://beds.localhost:3000,brm=http://mail.localhost:3000"` in
`.env.local`, then `npm run dev` and open those two addresses.
