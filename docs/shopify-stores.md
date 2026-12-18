# Cornell Bigger Beds and Big Red Mailroom: their Shopify stores

Shopify stays the storefront and checkout of both businesses. The console keeps a copy of their
orders and customers and turns each order into work: beds to deliver and pick up, packages to
expect and deliver. **It only reads.** Nothing in the code can change anything in Shopify.

| | Cornell Bigger Beds | Big Red Mailroom |
| --- | --- | --- |
| Store address | `nn691r-ff.myshopify.com` | `3f1gf6-9c.myshopify.com` |
| Module | `src/modules/cbb` | `src/modules/brm` |
| Settings prefix | `CBB_SHOPIFY_` | `BRM_SHOPIFY_` |

## Connecting a store (once each)

Orders then arrive by themselves every 15 minutes, with the dorm, room and tracking number the
student typed on the product page.

1. In Shopify's Dev Dashboard (the account that owns the stores), make an app, for example
   "SAI Console (read only)". Admin API scopes: `read_orders`, `read_all_orders`, `read_customers`,
   `read_products`. Nothing that starts with `write_`.
2. Ask for protected customer data access (name, email, phone, address): both modules need to know
   whose bed or package it is and where it goes.
3. Install the app on the store.
4. On the CTO's Mac, signed in to AWS (`aws sso login --profile sai`), from an up-to-date `main`:
   `scripts/aws/shopify-setup.sh` (or `… cbb` / `… brm` for one store). It asks for each app's client
   ID and secret without showing them, saves them in AWS Secrets Manager and restarts the console.
5. In each module: **Settings › Shopify › Check Shopify now**, then **Compare with Shopify**, which
   lists every order whose money is not the same on both sides.

`…_STORE` overrides the store's address and `…_ADMIN_TOKEN` takes an older custom app's token.
Only Live reads Shopify. Test mode has made-up orders.

## Without the connection

**Settings › Shopify** also takes Shopify's own files: Customers › Export and Orders › Export, as
CSV. The same file can be brought in again at any time: orders are recognised by their number and
customers by their Shopify id, so nothing is added twice. Shopify's order file has no dorms or
tracking numbers, so for the Mailroom the connection is much better.

## What counts

- Money: what Shopify calls total sales, so after discounts and refunds. Orders nobody paid are not
  counted and make no work until Shopify says they are paid.
- A "refund of 1 item" for less than half its price is a price correction: the customer keeps the
  bed or package.
