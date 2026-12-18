#!/bin/sh
# Connects Cornell Bigger Beds and Big Red Mailroom to their Shopify stores on AWS, read only (docs/shopify-stores.md):
#   scripts/aws/shopify-setup.sh          both stores
#   scripts/aws/shopify-setup.sh cbb      only Cornell Bigger Beds (or brm: only Big Red Mailroom)
# Run signed in as an admin (aws sso login --profile sai), from an up-to-date main. It
#   1. lets the console read sai/console/cbb-shopify-* and brm-shopify-* (CloudFormation: infra/aws/console.yaml),
#   2. asks for each Shopify app's client ID and secret WITHOUT echoing them and saves them in Secrets Manager,
#   3. restarts the console on the image it already runs.
# Nothing secret is printed or passed on the command line.
set -eu
case "${1:-both}" in
  both) STORES='cbb brm' ;;
  cbb|brm) STORES=$1 ;;
  *) echo 'usage: shopify-setup.sh [cbb|brm]'; exit 1 ;;
esac
export AWS_PROFILE="${AWS_PROFILE:-sai}" AWS_REGION="${AWS_REGION:-us-east-1}"
cd "$(dirname "$0")/../.."
[ -f .env.aws ] || { echo "Missing .env.aws (plain settings). See docs/aws.md."; exit 1; }

echo "1/3 Letting the console read the Shopify secrets (CloudFormation)..."
scripts/aws/stack.sh

for STORE in $STORES; do
  case "$STORE" in cbb) NAME='Cornell Bigger Beds' ;; *) NAME='Big Red Mailroom' ;; esac
  echo "2/3 $NAME: its Shopify app's Client ID, then its Client secret (Dev Dashboard > the app > Settings)."
  scripts/aws/set-secret.sh "$STORE-shopify-client-id"
  scripts/aws/set-secret.sh "$STORE-shopify-client-secret"
done

echo "3/3 Restarting the console..."
IMAGE=$(aws ecs describe-express-gateway-service \
  --service-arn "arn:aws:ecs:$AWS_REGION:$(aws sts get-caller-identity --query Account --output text):service/default/sai-console" \
  --query 'service.activeConfigurations[0].primaryContainer.image' --output text)
scripts/aws/console-service.sh "${IMAGE##*:}"
echo "Done. In a few minutes, in each module: Settings > Shopify > Check Shopify now."
