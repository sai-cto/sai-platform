#!/bin/sh
# Creates the console's ECS Express service, or updates its settings (docs/aws.md).
#   scripts/aws/console-service.sh [image-tag]     (default tag: latest)
#
# Plain settings come from .env.aws (git-ignored; see docs/aws.md for the list). Secrets come from
# Secrets Manager by reference: their values never pass through this script.
set -eu
. "$(dirname "$0")/lib.sh"
cd "$(dirname "$0")/../.."
[ -f .env.aws ] || { echo "Missing .env.aws (plain settings). See docs/aws.md."; exit 1; }
set -a; . ./.env.aws; set +a

TAG="${1:-latest}"
IMAGE="$(out ImageRepositoryUri):$TAG"
SITE_URL=$(out SiteUrl)
ORIGINS="$SITE_URL${WEBSITE_INTAKE_ORIGINS_VERCEL:+,$WEBSITE_INTAKE_ORIGINS_VERCEL}${WEBSITE_INTAKE_ORIGINS_EXTRA:+,$WEBSITE_INTAKE_ORIGINS_EXTRA}"
EXISTING=$(aws ecs describe-services --cluster default --services sai-console \
  --query 'services[?status==`ACTIVE`].serviceArn' --output text 2>/dev/null || true)
APP_URL="${APP_URL:-}"
# The console's own address (APP_URL, e.g. https://console.studentagencies.com): once it differs
# from the ECS Express endpoint, people who open the endpoint are sent to it
# (src/core/console-address.ts). The endpoint itself keeps serving /api/… for the health check,
# the scheduler, webhooks and the website form.
REDIRECT_FROM=""
if [ -n "$EXISTING" ] && [ -n "$APP_URL" ]; then
  ENDPOINT=$(aws ecs describe-express-gateway-service --service-arn "$EXISTING" \
    --query 'service.activeConfigurations[0].ingressPaths[0].endpoint' --output text 2>/dev/null || true)
  ENDPOINT_HOST=$(printf '%s' "$ENDPOINT" | sed -e 's#^https://##' -e 's#/.*##')
  APP_HOST=$(printf '%s' "$APP_URL" | sed -e 's#^https://##' -e 's#/.*##')
  if [ -n "$ENDPOINT_HOST" ] && [ "$ENDPOINT_HOST" != None ] && [ "$ENDPOINT_HOST" != "$APP_HOST" ]; then
    REDIRECT_FROM="$ENDPOINT_HOST"
  fi
fi

# Optional secrets: passed to the app only once they exist (scripts/aws/set-secret.sh).
secret_arn() { aws secretsmanager describe-secret --secret-id "sai/console/$1" --query ARN --output text 2>/dev/null || true; }
# The resident portal's address, once scripts/aws/resident-portal.sh has made it.
RESIDENT_PORTAL_URL=$(aws cloudformation describe-stacks --stack-name sai-resident-portal \
  --query "Stacks[0].Outputs[?OutputKey=='PortalUrl'].OutputValue" --output text 2>/dev/null || true)
MAPS_SERVER=$(secret_arn google-maps-server-key); MAPS_BROWSER=$(secret_arn google-maps-browser-key)
# Authorize.net: card payments switch on once the three SANDBOX keys exist (docs/hhmc-payments.md).
# The real account is used only with AUTHORIZENET_LIVE=true in .env.aws AND its three keys (CTO approval).
# HHMC customer emails through Microsoft 365 (docs/hhmc-emails.md): on once the client secret exists
# and .env.aws names the app (HHMC_MAIL_CLIENT_ID).
HHMC_MAIL_SECRET=$(secret_arn hhmc-mail-client-secret)
# BRSS customer emails through Microsoft 365 as brss@ (docs/brss/emails.md): on once the client
# secret exists and .env.aws names the app and the mailbox (BRSS_MAIL_CLIENT_ID, BRSS_MAIL_FROM). Customers themselves are emailed
# only with BRSS_MAIL_CUSTOMERS=on in .env.aws (the CTO's switch) AND the managers' Settings switch.
BRSS_MAIL_SECRET=$(secret_arn brss-mail-client-secret)
# Real Estate's mailbox, for resident sign-in codes and notices (docs/real-estate/EMAIL.md): connected
# once its secret exists and .env.aws has SARE_MAIL_CLIENT_ID and SARE_MAIL_FROM. Real residents are
# emailed only with SARE_MAIL_RESIDENTS=true in .env.aws (CTO approval).
SARE_MAIL_SECRET=$(secret_arn sare-mail-client-secret)
# The Cornellian's read-only Shopify connection (docs/cornellian.md): on once its secrets exist.
SHOPIFY_ID=$(secret_arn cornellian-shopify-client-id); SHOPIFY_SECRET=$(secret_arn cornellian-shopify-client-secret); SHOPIFY_TOKEN=$(secret_arn cornellian-shopify-admin-token)
# Cornell Bigger Beds' and Big Red Mailroom's read-only Shopify connections (docs/shopify-stores.md), each on once its two secrets exist.
CBB_SHOPIFY_ID=$(secret_arn cbb-shopify-client-id); CBB_SHOPIFY_SECRET=$(secret_arn cbb-shopify-client-secret)
BRM_SHOPIFY_ID=$(secret_arn brm-shopify-client-id); BRM_SHOPIFY_SECRET=$(secret_arn brm-shopify-client-secret)
# The two shops' addresses (docs/shop-sites.md), once scripts/aws/shop-sites.sh has made them.
shop_host() { v=$(aws cloudformation describe-stacks --stack-name sai-shop-sites --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text 2>/dev/null || true); [ "$v" = None ] && v=; printf '%s' "$v"; }
BEDS_HOST=$(shop_host BedsHost); MAILROOM_HOST=$(shop_host MailroomHost)
SHOP_SITES=""; [ -n "$BEDS_HOST" ] && [ -n "$MAILROOM_HOST" ] && SHOP_SITES="cbb=https://$BEDS_HOST,brm=https://$MAILROOM_HOST"
# BRSS card payments (docs/brss/payments.md): Stripe TEST mode, on test data only, once the key exists.
BRSS_STRIPE_KEY=$(secret_arn brss-stripe-test-secret-key); BRSS_STRIPE_WH=$(secret_arn brss-stripe-test-webhook-secret)
# Real cards on live data: only with BRSS_PAYMENTS_LIVE=true in .env.aws AND both live secrets (CTO approval).
BRSS_STRIPE_LV_KEY=$(secret_arn brss-stripe-live-secret-key); BRSS_STRIPE_LV_WH=$(secret_arn brss-stripe-live-webhook-secret)
# The BRSS customer website (docs/brss/customer-site.md), once scripts/aws/brss-site.sh has made its
# address; at its own domain once DNS points there. Its switches come from .env.aws.
brss_site() { v=$(aws cloudformation describe-stacks --stack-name sai-brss-site --query "Stacks[0].$1[?$2Key=='$3'].$2Value | [0]" --output text 2>/dev/null || true); [ "$v" = None ] && v=; printf '%s' "$v"; }
BRSS_SITE_HOST=$(brss_site Outputs Output CloudFrontHost); BRSS_SITE_DOMAIN=$(brss_site Parameters Parameter SiteDomain)
CUSTOMER_SITE_URL=""; CUSTOMER_SITE_ALSO=""
if [ -n "$BRSS_SITE_HOST" ]; then
  CUSTOMER_SITE_URL="https://$BRSS_SITE_HOST"
  if [ -n "$BRSS_SITE_DOMAIN" ] && [ "$(dig +short CNAME "$BRSS_SITE_DOMAIN" | sed 's/\.$//')" = "$BRSS_SITE_HOST" ]; then
    CUSTOMER_SITE_URL="https://$BRSS_SITE_DOMAIN"; CUSTOMER_SITE_ALSO="$BRSS_SITE_HOST"
  fi
fi
# Rent payments through Stripe (docs/real-estate/TENANT_PORTAL.md): test mode uses Stripe once its two
# TEST secrets exist. Real money only with RENT_PAYMENTS_LIVE=true in .env.aws AND the two live
# secrets (CTO approval), and only once the portal itself is live.
RENT_SK=$(secret_arn rent-stripe-secret-key); RENT_WH=$(secret_arn rent-stripe-webhook-secret)
RENT_LV_SK=$(secret_arn rent-stripe-live-secret-key); RENT_LV_WH=$(secret_arn rent-stripe-live-webhook-secret)
ANET_SB_LOGIN=$(secret_arn authorizenet-sandbox-api-login-id); ANET_SB_KEY=$(secret_arn authorizenet-sandbox-transaction-key); ANET_SB_SIG=$(secret_arn authorizenet-sandbox-signature-key)
ANET_LV_LOGIN=$(secret_arn authorizenet-live-api-login-id); ANET_LV_KEY=$(secret_arn authorizenet-live-transaction-key); ANET_LV_SIG=$(secret_arn authorizenet-live-signature-key)

CONTAINER=$(SHOP_SITES="$SHOP_SITES" CBB_SHOPIFY_ID="$CBB_SHOPIFY_ID" CBB_SHOPIFY_SECRET="$CBB_SHOPIFY_SECRET" BRM_SHOPIFY_ID="$BRM_SHOPIFY_ID" BRM_SHOPIFY_SECRET="$BRM_SHOPIFY_SECRET" CUSTOMER_SITE_URL="$CUSTOMER_SITE_URL" CUSTOMER_SITE_ALSO="$CUSTOMER_SITE_ALSO" BRSS_STRIPE_LV_KEY="$BRSS_STRIPE_LV_KEY" BRSS_STRIPE_LV_WH="$BRSS_STRIPE_LV_WH" BRSS_MAIL_SECRET="$BRSS_MAIL_SECRET" BRSS_STRIPE_KEY="$BRSS_STRIPE_KEY" BRSS_STRIPE_WH="$BRSS_STRIPE_WH" SARE_MAIL_SECRET="$SARE_MAIL_SECRET" RENT_SK="$RENT_SK" RENT_WH="$RENT_WH" RENT_LV_SK="$RENT_LV_SK" RENT_LV_WH="$RENT_LV_WH" RENT_PAYMENTS_LIVE="${RENT_PAYMENTS_LIVE:-}" RESIDENT_PORTAL_URL="$RESIDENT_PORTAL_URL" SHOPIFY_ID="$SHOPIFY_ID" SHOPIFY_SECRET="$SHOPIFY_SECRET" SHOPIFY_TOKEN="$SHOPIFY_TOKEN" HHMC_MAIL_SECRET="$HHMC_MAIL_SECRET" ANET_SB_LOGIN="$ANET_SB_LOGIN" ANET_SB_KEY="$ANET_SB_KEY" ANET_SB_SIG="$ANET_SB_SIG" ANET_LV_LOGIN="$ANET_LV_LOGIN" ANET_LV_KEY="$ANET_LV_KEY" ANET_LV_SIG="$ANET_LV_SIG" AUTHORIZENET_LIVE="${AUTHORIZENET_LIVE:-}" MAPS_SERVER="$MAPS_SERVER" MAPS_BROWSER="$MAPS_BROWSER" ORIGINS="$ORIGINS" IMAGE="$IMAGE" APP_URL="$APP_URL" REDIRECT_FROM="$REDIRECT_FROM" DB_HOST="$(out DatabaseHost)" BUCKET="$(out UploadsBucketName)" \
  DB_SECRET="$(out DatabaseOwnerSecretArn)" LINK_SECRET="$(out LinkSigningSecretArn)" CRON_SECRET_ARN="$(out CronSecretArn)" \
  MS_SECRET="$(out MicrosoftClientSecretArn)" LOG_GROUP="$(out LogGroupName)" node -e '
const e = process.env;
const anet = Boolean(e.ANET_SB_LOGIN && e.ANET_SB_KEY && e.ANET_SB_SIG);
const anetLive = anet && e.AUTHORIZENET_LIVE === "true" && Boolean(e.ANET_LV_LOGIN && e.ANET_LV_KEY && e.ANET_LV_SIG);
const sareMail = Boolean(e.SARE_MAIL_SECRET && e.SARE_MAIL_CLIENT_ID && e.SARE_MAIL_FROM);
const rent = Boolean(e.RENT_SK && e.RENT_WH);
const rentLiveKeys = Boolean(e.RENT_LV_SK && e.RENT_LV_WH);
const hhmcMail = Boolean(e.HHMC_MAIL_SECRET && e.HHMC_MAIL_CLIENT_ID);
const brssLive = Boolean(e.BRSS_STRIPE_LV_KEY && e.BRSS_STRIPE_LV_WH);
const brssMail = Boolean(e.BRSS_MAIL_SECRET && e.BRSS_MAIL_CLIENT_ID && e.BRSS_MAIL_FROM);
const env = {
  NODE_ENV: "production", AWS_REGION: e.AWS_REGION,
  PILOT_MODE: e.PILOT_MODE, PILOT_ACCOUNTS: e.PILOT_ACCOUNTS,
  // Email through Amazon SES; until customers are approved only the allow-listed addresses get it.
  EMAIL_PROVIDER: e.EMAIL_PROVIDER, EMAIL_FROM: e.EMAIL_FROM, EMAIL_ALLOWED_RECIPIENTS: e.EMAIL_ALLOWED_RECIPIENTS,
  MICROSOFT_CLIENT_ID: e.MICROSOFT_CLIENT_ID, MICROSOFT_TENANT_ID: e.MICROSOFT_TENANT_ID,
  WEBSITE_INTAKE_ENVIRONMENT: e.WEBSITE_INTAKE_ENVIRONMENT, WEBSITE_INTAKE_ORIGINS: e.ORIGINS,
  DATABASE_POOL_MAX: e.DATABASE_POOL_MAX || "5",
  DB_HOST: e.DB_HOST, DB_NAME: "sai", DB_USER: "sai_owner",
  FILE_STORAGE_BUCKET: e.BUCKET, PORT: "3000",
  ...(e.APP_URL ? { APP_URL: e.APP_URL } : {}),
  ...(e.SHOP_SITES ? { SHOP_SITES: e.SHOP_SITES } : {}),
  // Old addresses that send people to APP_URL (the ECS endpoint, once the console has its own name).
  ...(e.REDIRECT_FROM ? { CONSOLE_REDIRECT_FROM: e.REDIRECT_FROM } : {}),
  // The customer link address (pay.<website domain>) and where its bare address goes. Set only
  // once that address works (docs/aws.md): links in emails then use it.
  ...(e.CUSTOMER_LINK_URL ? { CUSTOMER_LINK_URL: e.CUSTOMER_LINK_URL } : {}),
  ...(e.CUSTOMER_LINK_HOME_URL ? { CUSTOMER_LINK_HOME_URL: e.CUSTOMER_LINK_HOME_URL } : {}),
  // Test mode until RESIDENT_PORTAL_ENVIRONMENT=live is put in .env.aws (CTO approval).
  ...(e.RESIDENT_PORTAL_URL ? { RESIDENT_PORTAL_URL: e.RESIDENT_PORTAL_URL } : {}),
  ...(e.RESIDENT_PORTAL_ENVIRONMENT ? { RESIDENT_PORTAL_ENVIRONMENT: e.RESIDENT_PORTAL_ENVIRONMENT } : {}),
  ...(sareMail ? { SARE_MAIL_CLIENT_ID: e.SARE_MAIL_CLIENT_ID, SARE_MAIL_FROM: e.SARE_MAIL_FROM } : {}),
  ...(sareMail && e.SARE_MAIL_RESIDENTS === "true" ? { SARE_MAIL_RESIDENTS: "true" } : {}),
  ...(rent || rentLiveKeys ? { RENT_PAYMENTS_PROVIDER: "stripe" } : {}),
  ...(rentLiveKeys && e.RENT_PAYMENTS_LIVE === "true" ? { RENT_PAYMENTS_LIVE: "true" } : {}),
  ...(anet ? { PAYMENT_PROVIDER: "authorizenet" } : {}),
  ...(anetLive ? { AUTHORIZENET_LIVE_ENABLED: "true" } : {}),
  // BRSS cards: Stripe test mode once its key exists (the app refuses a live key and live data).
  ...(e.BRSS_STRIPE_KEY ? { BRSS_CARD_PROCESSOR: "stripe" } : e.CUSTOMER_SITE_URL ? { BRSS_CARD_PROCESSOR: "simulator" } : {}),
  ...(e.BRSS_STRIPE_PUBLISHABLE_KEY ? { BRSS_STRIPE_PUBLISHABLE_KEY: e.BRSS_STRIPE_PUBLISHABLE_KEY } : {}),
  ...(e.BRSS_STRIPE_LIVE_PUBLISHABLE_KEY ? { BRSS_STRIPE_LIVE_PUBLISHABLE_KEY: e.BRSS_STRIPE_LIVE_PUBLISHABLE_KEY } : {}),
  ...(brssLive && e.BRSS_PAYMENTS_LIVE === "true" ? { BRSS_PAYMENTS_LIVE: "true" } : {}),
  // The BRSS customer website: Test mode data until BRSS_SITE_ENVIRONMENT=live (CTO approval).
  ...(e.CUSTOMER_SITE_URL ? { CUSTOMER_SITE_URL: e.CUSTOMER_SITE_URL, CUSTOMER_SITE_ALSO: e.CUSTOMER_SITE_ALSO } : {}),
  ...(e.CUSTOMER_SITE_URL && e.BRSS_SITE_ENVIRONMENT === "live" ? { BRSS_SITE_ENVIRONMENT: "live", BRSS_SITE_ANALYTICS: e.BRSS_SITE_ANALYTICS } : {}),
  ...(brssMail ? { BRSS_MAIL_PROVIDER: "graph", BRSS_MAIL_CLIENT_ID: e.BRSS_MAIL_CLIENT_ID, BRSS_MAIL_FROM: e.BRSS_MAIL_FROM, BRSS_MAIL_TEST_TO: e.BRSS_MAIL_TEST_TO } : {}),
  ...(brssMail && e.BRSS_MAIL_CUSTOMERS === "on" ? { BRSS_MAIL_CUSTOMERS: "on" } : {}),
  // The bigredboxes.com order form (docs/brss/website-orders.md): off unless .env.aws sets where its
  // orders are saved (sandbox or live) and the site addresses allowed to post.
  ...(e.BRSS_WEBSITE_ORDERS && e.BRSS_WEBSITE_ORDER_ORIGINS ? { BRSS_WEBSITE_ORDERS: e.BRSS_WEBSITE_ORDERS, BRSS_WEBSITE_ORDER_ORIGINS: e.BRSS_WEBSITE_ORDER_ORIGINS } : {}),
  ...(hhmcMail ? { HHMC_MAIL_PROVIDER: "graph", HHMC_MAIL_CLIENT_ID: e.HHMC_MAIL_CLIENT_ID, HHMC_MAIL_FROM: e.HHMC_MAIL_FROM || "hiredhands@studentagencies.com", HHMC_TEST_EMAIL_TO: e.HHMC_TEST_EMAIL_TO } : {}),
};
const secrets = [
  ["DB_PASSWORD", e.DB_SECRET + ":password::"],
  ["LINK_SIGNING_SECRET", e.LINK_SECRET],
  ["CRON_SECRET", e.CRON_SECRET_ARN],
  ["MICROSOFT_CLIENT_SECRET", e.MS_SECRET],
  ...(e.MAPS_SERVER ? [["GOOGLE_MAPS_API_KEY", e.MAPS_SERVER]] : []),
  ...(e.MAPS_BROWSER ? [["GOOGLE_MAPS_EMBED_KEY", e.MAPS_BROWSER]] : []),
  ...(hhmcMail ? [["HHMC_MAIL_CLIENT_SECRET", e.HHMC_MAIL_SECRET]] : []),
  ...(brssMail ? [["BRSS_MAIL_CLIENT_SECRET", e.BRSS_MAIL_SECRET]] : []),
  ...["CBB", "BRM"].flatMap((m) => { const id = e[m + "_SHOPIFY_ID"], secret = e[m + "_SHOPIFY_SECRET"]; return id && secret ? [[m + "_SHOPIFY_CLIENT_ID", id], [m + "_SHOPIFY_CLIENT_SECRET", secret]] : []; }),
  ...(e.SHOPIFY_ID && e.SHOPIFY_SECRET ? [["CORNELLIAN_SHOPIFY_CLIENT_ID", e.SHOPIFY_ID], ["CORNELLIAN_SHOPIFY_CLIENT_SECRET", e.SHOPIFY_SECRET]] : []),
  ...(e.SHOPIFY_TOKEN ? [["CORNELLIAN_SHOPIFY_ADMIN_TOKEN", e.SHOPIFY_TOKEN]] : []),
  ...(sareMail ? [["SARE_MAIL_CLIENT_SECRET", e.SARE_MAIL_SECRET]] : []),
  ...(rent ? [["STRIPE_RENT_SECRET_KEY", e.RENT_SK], ["STRIPE_RENT_WEBHOOK_SECRET", e.RENT_WH]] : []),
  ...(rentLiveKeys ? [["STRIPE_RENT_LIVE_SECRET_KEY", e.RENT_LV_SK], ["STRIPE_RENT_LIVE_WEBHOOK_SECRET", e.RENT_LV_WH]] : []),
  ...(e.BRSS_STRIPE_KEY ? [["BRSS_STRIPE_SECRET_KEY", e.BRSS_STRIPE_KEY]] : []),
  ...(e.BRSS_STRIPE_WH ? [["BRSS_STRIPE_WEBHOOK_SECRET", e.BRSS_STRIPE_WH]] : []),
  ...(brssLive ? [["BRSS_STRIPE_LIVE_SECRET_KEY", e.BRSS_STRIPE_LV_KEY], ["BRSS_STRIPE_LIVE_WEBHOOK_SECRET", e.BRSS_STRIPE_LV_WH]] : []),
  ...(anet ? [["AUTHORIZENET_SANDBOX_API_LOGIN_ID", e.ANET_SB_LOGIN], ["AUTHORIZENET_SANDBOX_TRANSACTION_KEY", e.ANET_SB_KEY], ["AUTHORIZENET_SANDBOX_SIGNATURE_KEY", e.ANET_SB_SIG]] : []),
  ...(anetLive ? [["AUTHORIZENET_LIVE_API_LOGIN_ID", e.ANET_LV_LOGIN], ["AUTHORIZENET_LIVE_TRANSACTION_KEY", e.ANET_LV_KEY], ["AUTHORIZENET_LIVE_SIGNATURE_KEY", e.ANET_LV_SIG]] : []),
];
process.stdout.write(JSON.stringify({
  image: e.IMAGE, containerPort: 3000,
  awsLogsConfiguration: { logGroup: e.LOG_GROUP, logStreamPrefix: "console" },
  environment: Object.entries(env).filter(([, v]) => v).map(([name, value]) => ({ name, value: String(value) })),
  secrets: secrets.map(([name, valueFrom]) => ({ name, valueFrom })),
}));
')

ensure_cluster
NETWORK="securityGroups=$(out AppSecurityGroupId),subnets=$(subnets)"
if [ -z "$EXISTING" ]; then
  aws ecs create-express-gateway-service --cluster default --service-name sai-console \
    --execution-role-arn "$(out TaskExecutionRoleArn)" --task-role-arn "$(out TaskRoleArn)" \
    --infrastructure-role-arn "$(out ExpressInfrastructureRoleArn)" \
    --health-check-path /api/health --cpu 512 --memory 1024 --cpu-architecture ARM64 \
    --scaling-target minTaskCount=1,maxTaskCount=2 \
    --network-configuration "$NETWORK" --primary-container "$CONTAINER" \
    --query 'service.[serviceArn,status.statusCode]' --output text
else
  aws ecs update-express-gateway-service --service-arn "$EXISTING" \
    --execution-role-arn "$(out TaskExecutionRoleArn)" --task-role-arn "$(out TaskRoleArn)" \
    --health-check-path /api/health --cpu 512 --memory 1024 \
    --scaling-target minTaskCount=1,maxTaskCount=2 \
    --network-configuration "$NETWORK" --primary-container "$CONTAINER" \
    --query 'service.[serviceArn,status.statusCode]' --output text
fi
