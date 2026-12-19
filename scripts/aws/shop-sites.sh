#!/bin/sh
# The websites of Cornell Bigger Beds and Big Red Mailroom on AWS (docs/shop-sites.md), in test mode.
# Signed in: aws sso login --profile sai
#
#   scripts/aws/shop-sites.sh         makes their two CloudFront addresses and serves the sites there.
#                                     Again: changes nothing.
#   scripts/aws/shop-sites.sh off     takes both sites away from their addresses (the addresses stay)
#
# The version that runs, and every other setting, stays as it is.
set -eu
. "$(dirname "$0")/lib.sh"
cd "$(dirname "$0")/../.."
STACK=sai-shop-sites
SERVICE="arn:aws:ecs:$AWS_REGION:$(aws sts get-caller-identity --query Account --output text):service/default/sai-console"

container() {
  aws ecs describe-express-gateway-service --service-arn "$SERVICE" \
    --query 'service.activeConfigurations[0].primaryContainer' --output json
}
# Puts SHOP_SITES (empty: takes it away) among the console's plain settings; restarts it only if that changed.
apply() {
  CURRENT=$(container)
  NEXT=$(printf '%s' "$CURRENT" | jq -c --arg v "$1" '.environment = (([.environment[] | select(.name != "SHOP_SITES")] + (if $v == "" then [] else [{name: "SHOP_SITES", value: $v}] end)) | sort_by(.name))')
  if [ "$(printf '%s' "$CURRENT" | jq -c '.environment | sort_by(.name)')" = "$(printf '%s' "$NEXT" | jq -c '.environment')" ]; then
    echo "The console already has this setting."
    return
  fi
  aws ecs update-express-gateway-service --service-arn "$SERVICE" --primary-container "$NEXT" --query 'service.status.statusCode' --output text
  echo "The console is restarting with the new setting (about 10 minutes, without downtime)."
}
host() { aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text; }

case "${1:-}" in
  '')
    ENDPOINT=$(aws ecs describe-express-gateway-service --service-arn "$SERVICE" --query 'service.activeConfigurations[0].ingressPaths[0].endpoint' --output text)
    aws cloudformation deploy --stack-name "$STACK" --template-file infra/aws/shop-sites.yaml --no-fail-on-empty-changeset \
      --parameter-overrides ConsoleHost="${ENDPOINT#https://}" --tags project=sai-console
    BEDS=$(host BedsHost); MAIL=$(host MailroomHost)
    apply "cbb=https://$BEDS,brm=https://$MAIL"
    echo "Cornell Bigger Beds: https://$BEDS"
    echo "Big Red Mailroom:    https://$MAIL"
    ;;
  off) apply "" ;;
  *) echo "Usage: scripts/aws/shop-sites.sh [off]"; exit 1 ;;
esac
