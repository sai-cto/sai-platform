# Running on AWS

The SAI Console and the Hired Hands website run on AWS in account `960129066398`, region
`us-east-1` (N. Virginia). It is the only hosting the deploy workflow targets; the earlier Vercel + Neon setup is not deployed to.
HHMC card payments go through Authorize.net (`docs/hhmc-payments.md`) and HHMC customer email
through Microsoft 365 / Graph (`docs/hhmc-emails.md`). The release in production: `docs/RELEASE.md`.

- SAI Console: <https://sa-c95d7b62b8154ff2a92f661e2c28a8a2.ecs.us-east-1.on.aws>
- Hired Hands website: <https://d19nd4qfh33bnj.cloudfront.net> (the deploy points its quote form at the
  AWS console, whatever address `hiredhands-site/free-quote.html` holds in the repository)
- Microsoft sign-in redirect URI (registered in Entra):
  `https://sa-c95d7b62b8154ff2a92f661e2c28a8a2.ecs.us-east-1.on.aws/api/auth/microsoft/callback`

| What | Where |
| --- | --- |
| SAI Console | ECS Express Mode service `sai-console` (Fargate, ARM, 0.5 vCPU / 1 GB) behind its load balancer |
| Database | RDS PostgreSQL 18 `sai-console` (db.t4g.micro, 20 GB gp3, encrypted, 7-day backups, not public) |
| Uploaded files | S3 bucket `sai-console-files-960129066398` (private, encrypted, versioned) |
| Secrets | Secrets Manager `sai/console/*` |
| Scheduler | EventBridge rule `sai-console-daily` (every 15 minutes, despite its name) → `/api/cron/scheduled` |
| Website | S3 bucket `hiredhands-site-960129066398` + CloudFront |
| Deploys | GitHub Actions `.github/workflows/deploy-aws.yml` on every push to `main` |
| Everything above | CloudFormation stack `sai-console` from `infra/aws/console.yaml` |

## Why these services

Requirements: server-rendered Next.js 16, automatic deploys from `main`, a database that is not
reachable from the internet, low cost at our size, and simple enough for a student team.

- **App Runner**: closed to new customers since 30 April 2026. Not an option.
- **Amplify Hosting**: good for static sites, and it runs the website-style part of Next.js, but
  its server-side compute cannot join a VPC. The database would have to be public. Rejected for
  the console; we don't need it for the website either (plain S3 + CloudFront is simpler).
- **ECS Fargate (Express Mode)**: AWS's replacement for App Runner. One command creates the
  service, the HTTPS load balancer, its address and autoscaling. Tasks run inside our VPC, so
  the database stays private. Chosen.
- **Lightsail containers + database**: about half the price, but PostgreSQL only up to 16 (we
  run 18) and no documented private path from containers to the database. Rejected.
- **Database: RDS PostgreSQL vs Aurora Serverless v2**: Aurora's minimum capacity costs more than
  a db.t4g.micro at our size, and we don't need its scaling. RDS chosen (PostgreSQL 18).

## Monthly cost (estimate, us-east-1)

| Item | ~$/month |
| --- | --- |
| Load balancer (ALB) + its public IPv4 addresses | 23 |
| Fargate task, ARM 0.5 vCPU / 1 GB, always on + public IPv4 | 18 |
| RDS db.t4g.micro + 20 GB gp3 (backups up to 20 GB are free) | 15 |
| Secrets Manager (4 secrets), CloudWatch logs, ECR, S3, CloudFront, EventBridge | 3 |
| **Total** | **~55-60** |

A budget alert in AWS Budgets emails the CTO address above $50/month.

## How it fits together

- The app connects to the database as `sai_app` (row-level security applies). Migrations run as
  the owner `sai_owner`. On every start the container (`scripts/aws/start.sh`) builds the owner
  address from the `sai/console/database-owner` secret, runs `scripts/demo-prepare.ts`
  (app role, migrations, pilot accounts) and starts Next.js.
- The database only accepts connections from the console's security group. To run a one-off
  job against it, run it as an ECS task with that security group. Two such jobs are scripted:
  - `scripts/aws/restore-db.sh <dump.sql.gz>`: loads a plain-SQL dump into an empty database.
  - `scripts/aws/import-movegistics.sh [data/movegistics]`: the guarded Movegistics import
    (same as `npm run hhmc:import:pilot`), run with the console image. Safe to re-run.
  - `scripts/aws/import-sare.sh [data/appfolio-raw]`: the guarded AppFolio import for Real Estate
    (scrubs the CSVs, uploads only them, then checks the app's numbers against AppFolio's totals).
  - `scripts/aws/query.sh "select ..."`: one read-only query (writes are refused), for checks.
  Both upload their input to the private transfer bucket, use a 15-minute link, and delete it.
- The certificate of the database is verified (`sslmode=verify-full`, Amazon RDS CA bundle in
  the image).

## Settings

Plain settings are in the service definition; secrets come from Secrets Manager. Never put a
secret value in a file in this repository.

| Name | Source |
| --- | --- |
| `PILOT_MODE`, `PILOT_ACCOUNTS`, `APP_URL` | service settings |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_TENANT_ID` | service settings |
| `MICROSOFT_CLIENT_SECRET` | secret `sai/console/microsoft-client-secret` |
| `LINK_SIGNING_SECRET` | secret `sai/console/link-signing-secret` |
| `CRON_SECRET` | secret `sai/console/cron-secret` |
| `DB_PASSWORD` (owner) | secret `sai/console/database-owner` |
| `DB_HOST`, `DB_NAME`, `DB_USER` | service settings |
| `FILE_STORAGE_BUCKET` | service settings |
| `WEBSITE_INTAKE_ORIGINS`, `WEBSITE_INTAKE_ENVIRONMENT` | service settings |
| `DATABASE_POOL_MAX` | service settings |
| `EMAIL_PROVIDER` (`ses`), `EMAIL_FROM`, `EMAIL_ALLOWED_RECIPIENTS` | service settings (docs/hhmc-emails.md) |
| `HHMC_MAIL_PROVIDER` (`graph`), `HHMC_MAIL_CLIENT_ID`, `HHMC_MAIL_FROM`; `HHMC_MAIL_CLIENT_SECRET` | service settings; secret `sai/console/hhmc-mail-client-secret` (HHMC customer emails through Microsoft 365: `scripts/aws/hhmc-mail-setup.sh <client-id>`, docs/hhmc-emails.md) |
| `BRSS_MAIL_PROVIDER` (`graph`), `BRSS_MAIL_CLIENT_ID`, `BRSS_MAIL_FROM`, `BRSS_MAIL_TEST_TO`, `BRSS_MAIL_CUSTOMERS`; `BRSS_MAIL_CLIENT_SECRET` | service settings; secret `sai/console/brss-mail-client-secret` (BRSS customer emails through Microsoft 365 as brss@: `scripts/aws/brss-mail-setup.sh <client-id> <mailbox> <test inbox>`, docs/brss/emails.md). Customers are emailed only with `BRSS_MAIL_CUSTOMERS=on` in `.env.aws` (CTO) and the managers' Settings switch. |
| `SARE_MAIL_CLIENT_ID`, `SARE_MAIL_FROM`; `SARE_MAIL_CLIENT_SECRET` | service settings; secret `sai/console/sare-mail-client-secret` (Real Estate's mailbox, docs/real-estate/EMAIL.md) |
| `SARE_MAIL_RESIDENTS` | passed only when `.env.aws` has `SARE_MAIL_RESIDENTS=true` (CTO approval): emails real residents |
| `STRIPE_RENT_SECRET_KEY`, `STRIPE_RENT_WEBHOOK_SECRET` | secrets `sai/console/rent-stripe-{secret-key,webhook-secret}`: Stripe's test mode (docs/real-estate/TENANT_PORTAL.md) |
| `STRIPE_RENT_LIVE_SECRET_KEY`, `STRIPE_RENT_LIVE_WEBHOOK_SECRET`; `RENT_PAYMENTS_LIVE` | secrets `sai/console/rent-stripe-live-…`; they charge nothing until `.env.aws` has `RENT_PAYMENTS_LIVE=true` (CTO approval) |
| `GOOGLE_MAPS_API_KEY` (server), `GOOGLE_MAPS_EMBED_KEY` (browser) | secrets `sai/console/google-maps-server-key`, `sai/console/google-maps-browser-key` (optional) |
| `CORNELLIAN_SHOPIFY_CLIENT_ID`, `CORNELLIAN_SHOPIFY_CLIENT_SECRET` (or `CORNELLIAN_SHOPIFY_ADMIN_TOKEN` for an older custom app) | secrets `sai/console/cornellian-shopify-{client-id,client-secret,admin-token}` (optional, read only: `scripts/aws/cornellian-shopify-setup.sh`, docs/cornellian.md) |
| `SHOP_SITES` | service setting, made by `scripts/aws/shop-sites.sh`: the addresses of the two shops (docs/shop-sites.md) |
| `CBB_SHOPIFY_CLIENT_ID`, `CBB_SHOPIFY_CLIENT_SECRET`, `BRM_SHOPIFY_CLIENT_ID`, `BRM_SHOPIFY_CLIENT_SECRET` | secrets `sai/console/{cbb,brm}-shopify-{client-id,client-secret}` (optional, read only: `scripts/aws/shopify-setup.sh cbb` and `brm`, docs/shopify-stores.md) |
| `AUTHORIZENET_SANDBOX_API_LOGIN_ID`, `AUTHORIZENET_SANDBOX_TRANSACTION_KEY`, `AUTHORIZENET_SANDBOX_SIGNATURE_KEY` | secrets `sai/console/authorizenet-sandbox-{api-login-id,transaction-key,signature-key}` (docs/hhmc-payments.md) |
| `AUTHORIZENET_LIVE_*` and `AUTHORIZENET_LIVE_ENABLED` | secrets `sai/console/authorizenet-live-…`; passed only when `.env.aws` has `AUTHORIZENET_LIVE=true` (CTO approval) |
| `BRSS_STRIPE_SECRET_KEY`, `BRSS_STRIPE_WEBHOOK_SECRET`; `BRSS_CARD_PROCESSOR` (`stripe`) | secrets `sai/console/brss-stripe-test-{secret-key,webhook-secret}` (Stripe TEST mode only; `BRSS_CARD_PROCESSOR` is set once the key exists: docs/brss/payments.md) |
| `CUSTOMER_SITE_URL`, `CUSTOMER_SITE_ALSO`, `BRSS_SITE_ENVIRONMENT`, `BRSS_SITE_ANALYTICS`; `BRSS_PAYMENTS_LIVE`, `BRSS_STRIPE_(LIVE_)PUBLISHABLE_KEY` | service settings, made by `scripts/aws/brss-site.sh` (the BRSS customer website, stack `sai-brss-site`: docs/brss/customer-site.md). Live data and live cards only with the CTO's approval. |
| `BRSS_STRIPE_LIVE_SECRET_KEY`, `BRSS_STRIPE_LIVE_WEBHOOK_SECRET` | secrets `sai/console/brss-stripe-live-{secret-key,webhook-secret}`; they charge nothing until `BRSS_PAYMENTS_LIVE=true` |
| `PAYMENT_PROVIDER` (`authorizenet`) | set by `scripts/aws/console-service.sh` once the three sandbox secrets exist |

To change a secret: `scripts/aws/set-secret.sh <name>` (it reads the value from your keyboard,
never from the command line), then redeploy.

## The installable app

The console installs as an app from the browser (`docs/pwa.md`). It needs nothing extra from
AWS: the site is already HTTPS (ECS Express's load balancer and certificate), and the headers
the app needs (`sw.js` never cached, the manifest's content type) come from `next.config.ts`
and the manifest route, which the load balancer passes through unchanged. If a CDN (CloudFront)
is ever put in front of the console, it must pass `Cache-Control` from the app through and not
cache `/sw.js`, `/app.webmanifest`, `/offline.html` or any page. The console's own address
(below) is such a CloudFront, set up that way: it caches nothing.

## The console's address (console.studentagencies.com)

The console's own address is `https://console.studentagencies.com`: CloudFront (stack resource
`ConsoleDistribution`) with its certificate, in front of the **same** ECS service. Same app, same
database, same deploys: a push to `main` updates it as before. CloudFront caches nothing
(Managed-CachingDisabled), passes every method, header and cookie, and tells the console the
visitor's address in `X-Forwarded-Host`. The domain's DNS stays at GoDaddy (Microsoft 365 email
uses it); only two records are added there.

The ECS Express endpoint (`https://sa-….ecs.us-east-1.on.aws`) keeps running underneath: it is
CloudFront's origin, the stack's `ConsoleUrl` (the scheduler calls it) and what the deploy's
health check calls. **Never set `ConsoleUrl` to the new address** (CloudFront would call itself).
People who open the endpoint are sent to the same page on the new address
(src/core/console-address.ts, set by `console-service.sh` once `APP_URL` differs from the
endpoint): pages only (GET), never `/api/…` (health check, scheduler, webhooks, the website's
quote form keep working there) and never the installed app's own files. The redirect is
temporary (307): browsers don't remember it, and removing `APP_URL` from `.env.aws` and running
`console-service.sh` undoes it.

Setting it up, from a Mac signed in to AWS (`aws sso login --profile sai`), repeating one command
until it says "Done" (each run says what to do next, then stops):

```bash
scripts/aws/console-domain.sh console.studentagencies.com
```

1. It requests the certificate and prints a CNAME (`_….console` → `_….acm-validations.aws`) to add
   at GoDaddy (Domain > DNS > Add New Record). AWS issues the certificate 5–30 minutes later.
2. It adds CloudFront to the stack and prints a second CNAME (`console` → `d….cloudfront.net`).
3. Once `https://console.studentagencies.com` answers: it asks you to add
   `https://console.studentagencies.com/api/auth/microsoft/callback` as a Redirect URI of the
   console's app registration in Microsoft Entra (keep the old one), then sets
   `APP_URL=https://console.studentagencies.com` in `.env.aws`, updates the service's settings
   (same version) and checks the old address now sends people to the new one.

After the switch: everyone signs in once on the new address (sign-in is per address). Links in new
emails use the new address; links in old emails still work (they are sent on to it). An app
installed from the old address still opens and lands on the new address, but as a page from
another site (on a computer, with a thin address bar): install it again from the new address
("Install app"), and remove the old one ("Reinstall app" in the old app shows how).

## The website's own domain (hiredhandsmoving.com)

The domain is registered at GoDaddy. Shopify only connects it (Shopify's domain page says
"Managed by GoDaddy"), so Shopify is not needed to move it. Three steps, each a stack update, so
nothing visible changes until switch day and every step can be undone:

1. `SITE_DOMAIN=hiredhandsmoving.com scripts/aws/stack.sh` creates a Route 53 zone (about $0.50 a
   month) with copies of today's records: the bare domain and www still point at Shopify, plus the
   Google and Salesforce TXT records and the MX record. The output `SiteNameServers` lists four
   nameservers.
2. At GoDaddy: Domain › DNS › Nameservers › "I'll use my own nameservers", enter those four. The
   site looks the same (same records). Then `SITE_CERTIFICATE=true scripts/aws/stack.sh`: the
   certificate for both names (checked through the zone, a few minutes) and both names on CloudFront.
3. Switch day: `SITE_LIVE=true scripts/aws/stack.sh` points both names at the new site. Undo:
   `SITE_LIVE=false scripts/aws/stack.sh` (back to Shopify; DNS caches are 5 minutes).

The site's CloudFront function sends www to the bare domain and the old Shopify addresses
(`/pages/free-quote`, `/pages/t-c`, `/policies/…`, `/products/…`) permanently to their new pages.
Quote forms from the domain are accepted once `WEBSITE_INTAKE_ORIGINS_EXTRA` in `.env.aws` lists it
and `console-service.sh` has run. The site's images and the user-agreement PDF live in
`hiredhands-site/images` and `files/`: nothing loads from Shopify, so the store can be closed.

## Customer links' address (pay.hiredhandsmoving.com)

Customer links look like `https://pay.hiredhandsmoving.com/e/1042-k7Qp9xRm2a` (estimate 1042) and
`…/i/2210-m3Tz8aQw4e` (invoice 2210): the document number and a 10-character random code
(src/core/links/short.ts). The code is the secret; nothing personal is in the link. Old long links
(`/l/<token>`) keep working and redirect to the short link.

`pay.` is CloudFront (stack resource `PayDistribution`) in front of the console. CloudFront passes
the visitor's address in `X-Forwarded-Host`; on that address the console serves only customer link
pages, their files and assets, sends the bare address to the website, and answers "not found" to
everything else (src/core/links/customer-host.ts, run in src/proxy.ts). Nothing is cached.

Setting it up (once):
1. Request the certificate in us-east-1 (DNS validation) for `pay.hiredhandsmoving.com`.
2. Add its check record, and `pay` → the distribution, at whichever DNS host the domain uses
   (GoDaddy until its nameservers are switched; the stack also keeps both in the Route 53 zone).
3. Once the certificate is issued:
   `PAY_DOMAIN=pay.hiredhandsmoving.com PAY_CERTIFICATE_ARN=… PAY_VALIDATION_NAME=… PAY_VALIDATION_VALUE=… scripts/aws/stack.sh`
   (the output `PayDistributionDomain` is the CNAME target).
4. When `https://pay.hiredhandsmoving.com/e/…` opens a link, put in `.env.aws`
   `CUSTOMER_LINK_URL=https://pay.hiredhandsmoving.com` and
   `CUSTOMER_LINK_HOME_URL=https://hiredhandsmoving.com`, then run `scripts/aws/console-service.sh <sha>`.
   From then on new links use the pay address. Removing the two lines goes back to the console's address.

## Signing in to AWS

Nobody uses the root user day to day. Sign in at the AWS access portal
<https://d-90666767f8.awsapps.com/start> as `cto-admin` (MFA required), or on the command line:

```bash
aws sso login --profile sai
```

## Deploying

Push to `main`. GitHub Actions first runs the **checks** (typecheck, lint, secret scan, every
integration test against PostgreSQL in Docker, and the end-to-end browser suite, about 20–30
minutes); only if they pass does it deploy. Then it builds the image, pushes it to ECR and updates the service; then it
uploads `hiredhands-site/` to S3 and clears CloudFront's cache. GitHub signs in to AWS with a
short-lived OIDC token; the role `sai-github-deploy` only accepts `main` of `sai-cto/sai-platform`.

A deploy of the console takes about 12–13 minutes: about 2 to build and push the image, and about
10 for ECS to start the new version, check it is healthy and drain the old one. The workflow
waits up to 30 minutes, fails at once if ECS reports the rollout failed, checks the running image
is the one just pushed, then calls `/api/health` over HTTPS. (Until December 2026 it used AWS's
`aws ecs wait services-stable`, which gives up after exactly 10 minutes, so a normal rollout
sometimes went red.)

To change the infrastructure, edit `infra/aws/console.yaml` and run `scripts/aws/stack.sh`.
When a change removes the task's access to a secret, first run `scripts/aws/console-service.sh`
so the service stops naming that secret, then `stack.sh`: the other way round, a new task cannot
start (ECS rolls back) and the running one would not restart.

## Backups and restores

- RDS keeps automated backups for 7 days (restore to any second in that window from the RDS
  console: *Restore to point in time*, into a new instance).
- Deleting the stack would keep a final snapshot of the database and keep the files bucket and
  secrets.
- For a portable copy, take a manual snapshot in the RDS console (*Actions → Take snapshot*).

## History

The console moved here from Vercel + Neon in November 2026 (a `pg_dump` restored with
`scripts/aws/restore-db.sh`, row counts matched). The deploy workflow no longer targets them. If
the old Vercel project is still connected to this repository, disconnect it in Vercel so it stops
building `main`, and delete the Neon database once nobody needs its copy.
