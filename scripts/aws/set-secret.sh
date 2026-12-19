#!/bin/sh
# Puts a new value into one of the console's secrets, read from the keyboard without echoing it
# (never pass a secret on the command line: it would land in your shell history).
#   scripts/aws/set-secret.sh microsoft-client-secret
# Then restart the console so it picks the value up: scripts/aws/console-service.sh <current image tag>
set -eu
. "$(dirname "$0")/lib.sh"
# (No braces in the usage text: a "}" inside ${1:?…} ends the expansion and corrupts the name.)
USAGE='usage: set-secret.sh (cbb|brm)-shopify-(client-id|client-secret)|microsoft-client-secret|link-signing-secret|cron-secret|google-maps-server-key|google-maps-browser-key|authorizenet-(sandbox|live)-(api-login-id|transaction-key|signature-key)|hhmc-mail-client-secret|brss-mail-client-secret|sare-mail-client-secret|rent-stripe-(secret-key|webhook-secret|live-secret-key|live-webhook-secret)|cornellian-shopify-(client-id|client-secret|admin-token)|brss-stripe-(test|live)-(secret-key|webhook-secret)'
NAME="${1:?$USAGE}"
case "$NAME" in
  microsoft-client-secret|link-signing-secret|cron-secret|google-maps-server-key|google-maps-browser-key) ;;
  # The client secret of the "SAI HHMC Mail" Entra app (sends as hiredhands@studentagencies.com only).
  hhmc-mail-client-secret) ;;
  # The client secret of the "SAI BRSS Mail" Entra app (sends as the BRSS mailbox only).
  brss-mail-client-secret) ;;
  # The client secret of the "SAI Real Estate Mail" Entra app (sends as the Real Estate mailbox only).
  sare-mail-client-secret) ;;
  # Stripe for rent, test and live apart. The live ones charge nothing until RENT_PAYMENTS_LIVE=true
  # in .env.aws (scripts/aws/console-service.sh), which needs the CTO's approval.
  rent-stripe-secret-key|rent-stripe-webhook-secret|rent-stripe-live-secret-key|rent-stripe-live-webhook-secret) ;;
  # The Cornellian's Shopify app (read only): client ID and secret, or an older custom app's token.
  cornellian-shopify-client-id|cornellian-shopify-client-secret|cornellian-shopify-admin-token) ;;
  # The read-only Shopify apps of Cornell Bigger Beds and Big Red Mailroom (docs/shopify-stores.md).
  cbb-shopify-client-id|cbb-shopify-client-secret|brm-shopify-client-id|brm-shopify-client-secret) ;;
  # Authorize.net keys. Sandbox and live are kept apart; the console uses the live ones only with
  # AUTHORIZENET_LIVE=true in .env.aws (scripts/aws/console-service.sh), which needs the CTO's approval.
  authorizenet-sandbox-api-login-id|authorizenet-sandbox-transaction-key|authorizenet-sandbox-signature-key) ;;
  authorizenet-live-api-login-id|authorizenet-live-transaction-key|authorizenet-live-signature-key) ;;
  # BRSS card payments: a Stripe TEST secret key and the test webhook's signing secret (docs/brss/payments.md).
  brss-stripe-test-secret-key|brss-stripe-test-webhook-secret) ;;
  # The LIVE ones charge nothing until BRSS_PAYMENTS_LIVE=true in .env.aws, which needs the CTO's approval.
  brss-stripe-live-secret-key|brss-stripe-live-webhook-secret) ;;
  *) echo "Unknown secret: $NAME"; exit 1 ;;
esac
printf 'Paste the value for sai/console/%s, then press Return: ' "$NAME"
stty -echo; IFS= read -r VALUE; stty echo; echo
[ -n "$VALUE" ] || { echo "Empty value: nothing changed."; exit 1; }
case "$NAME:$VALUE" in
  rent-stripe-secret-key:sk_test_*|rent-stripe-secret-key:rk_test_*|rent-stripe-live-secret-key:sk_live_*|rent-stripe-live-secret-key:rk_live_*) ;;
  rent-stripe-webhook-secret:whsec_*|rent-stripe-live-webhook-secret:whsec_*) ;;
  rent-stripe-*) unset VALUE; echo "Refused: that is not the right kind of Stripe key for $NAME. Nothing changed."; exit 1 ;;
  authorizenet-*-signature-key:*) printf '%s' "$VALUE" | grep -Eq '^[0-9A-Fa-f]{128}$' || { unset VALUE; echo "Refused: a Signature Key is 128 hex characters. Nothing changed."; exit 1; } ;;
  authorizenet-*-transaction-key:*) [ "${#VALUE}" -eq 16 ] || { unset VALUE; echo "Refused: a Transaction Key is 16 characters. Nothing changed."; exit 1; } ;;
  # Test keys only: a live key (sk_live_/rk_live_) is refused here as well as by the app.
  brss-stripe-test-secret-key:*) printf '%s' "$VALUE" | grep -Eq '^(sk|rk)_test_[A-Za-z0-9]+$' || { unset VALUE; echo "Refused: not a Stripe TEST secret key (sk_test_... or rk_test_...). Nothing changed."; exit 1; } ;;
  brss-stripe-live-secret-key:*) printf '%s' "$VALUE" | grep -Eq '^(sk|rk)_live_[A-Za-z0-9]+$' || { unset VALUE; echo "Refused: not a Stripe LIVE secret key (sk_live_... or rk_live_...). Nothing changed."; exit 1; } ;;
  brss-stripe-test-webhook-secret:*|brss-stripe-live-webhook-secret:*) printf '%s' "$VALUE" | grep -Eq '^whsec_[A-Za-z0-9]+$' || { unset VALUE; echo "Refused: a webhook signing secret starts with whsec_. Nothing changed."; exit 1; } ;;
esac
FILE=$(mktemp); trap 'rm -f "$FILE"' EXIT; chmod 600 "$FILE"
printf '%s' "$VALUE" > "$FILE"; unset VALUE
# The Google Maps, Authorize.net, HHMC and BRSS mail, Cornellian Shopify and BRSS Stripe keys are optional, so their secrets are created the first time a value is set.
aws secretsmanager describe-secret --secret-id "sai/console/$NAME" >/dev/null 2>&1 || \
  aws secretsmanager create-secret --name "sai/console/$NAME" --tags Key=project,Value=sai-console \
    --description "SAI Console: $NAME" --query Name --output text >/dev/null
aws secretsmanager put-secret-value --secret-id "sai/console/$NAME" --secret-string "file://$FILE" --query VersionId --output text >/dev/null
echo "Saved sai/console/$NAME."
