#!/bin/sh
# Connects the Cornellian's Shopify store to the console on AWS, read only (docs/cornellian.md), once:
#   scripts/aws/cornellian-shopify-setup.sh
# Run signed in as an admin (aws sso login --profile sai), from an up-to-date main. It
#   1. lets the console read sai/console/cornellian-shopify-* (CloudFormation: infra/aws/console.yaml),
#   2. asks for the Shopify app's client ID and secret WITHOUT echoing them and saves them in Secrets Manager,
#   3. restarts the console on the image it already runs.
# Nothing secret is printed or passed on the command line.
set -eu
export AWS_PROFILE="${AWS_PROFILE:-sai}" AWS_REGION="${AWS_REGION:-us-east-1}"
cd "$(dirname "$0")/../.."
[ -f .env.aws ] || { echo "Missing .env.aws (plain settings). See docs/aws.md."; exit 1; }

echo "1/3 Letting the console read its Shopify secrets (CloudFormation)..."
scripts/aws/stack.sh

echo "2/3 The Shopify app's Client ID, then its Client secret (Dev Dashboard › the app › Settings)."
scripts/aws/set-secret.sh cornellian-shopify-client-id
scripts/aws/set-secret.sh cornellian-shopify-client-secret

echo "3/3 Restarting the console..."
IMAGE=$(aws ecs describe-express-gateway-service \
  --service-arn "arn:aws:ecs:$AWS_REGION:$(aws sts get-caller-identity --query Account --output text):service/default/sai-console" \
  --query 'service.activeConfigurations[0].primaryContainer.image' --output text)
scripts/aws/console-service.sh "${IMAGE##*:}"
echo "Done. In a few minutes: the Cornellian › Dedications › Update data › Check Shopify now."
