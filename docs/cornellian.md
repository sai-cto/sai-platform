# The Cornellian: where its data comes from

The yearbook is sold in Shopify. Buyers of a dedication send their text and photos through a
Google Form; a Google Sheet ("Dedication Orders") and its own automation keep the list and send
the buyers' emails. **The console only reads.** It never changes Shopify, the sheet or the form,
and it emails nobody.

## By hand (works without any credential)

A manager opens **The Cornellian › Dedications › Update data** and brings in up to three files:

1. **Dedication Orders sheet:** File › Download › Comma-separated values (.csv).
2. **Form answers:** in the form, Responses › ⋮ › Download responses (.csv).
3. **Shopify orders** (for ads and sales): Orders › Export › All orders › CSV.

The same file can be brought in again at any time: nothing is added twice, and statuses,
assignments, dates and notes stay. Rows that could not be used are listed under Last updates.

## Connecting Shopify (optional, once)

Orders then arrive by themselves every 15 minutes, and file 3 is not needed.

1. In Shopify's Dev Dashboard (the account that owns the store), make an app, for example
   "SAI Console (read only)". Admin API scopes: `read_orders`, `read_all_orders`, `read_products`.
   Nothing that starts with `write_`.
2. Ask for protected customer data access (name and email): the module shows who bought what.
3. Install the app on the store.
4. On the CTO's Mac, signed in to AWS (`aws sso login --profile sai`), from an up-to-date `main`:
   `scripts/aws/cornellian-shopify-setup.sh`. It asks for the app's client ID and client secret
   without showing them, saves them in AWS Secrets Manager and restarts the console.

| Environment variable | Meaning |
| --- | --- |
| `CORNELLIAN_SHOPIFY_CLIENT_ID`, `CORNELLIAN_SHOPIFY_CLIENT_SECRET` | the app above |
| `CORNELLIAN_SHOPIFY_ADMIN_TOKEN` | instead of those two: the Admin API token of an older custom app |

Only Live reads Shopify. Test mode has made-up orders.
