#!/bin/sh
# The resident portal's address (docs/real-estate/TENANT_PORTAL.md): makes a random CloudFront address
# in front of the console, and tells the console to serve the portal there and nothing else.
# Run it after the portal is on main. Running it again changes nothing.
#   aws sso login --profile sai
#   sh scripts/aws/resident-portal.sh
# The version that runs, and every other setting, stays as it is. The portal is in test mode: only
# RESIDENT_PORTAL_ENVIRONMENT=live lets real residents in, and this script never sets that.
set -eu
. "$(dirname "$0")/lib.sh"
cd "$(dirname "$0")/../.."
STACK=sai-resident-portal

SERVICE=$(aws ecs describe-services --cluster default --services sai-console --query 'services[0].serviceArn' --output text)
ENDPOINT=$(aws ecs describe-express-gateway-service --service-arn "$SERVICE" \
  --query 'service.activeConfigurations[0].ingressPaths[0].endpoint' --output text)
aws cloudformation deploy --stack-name "$STACK" --template-file infra/aws/resident-portal.yaml \
  --no-fail-on-empty-changeset --parameter-overrides ConsoleHost="${ENDPOINT#https://}" --tags project=sai-console
URL=$(aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='PortalUrl'].OutputValue" --output text)

# Plain settings and references to secrets only: the secrets' values are not in here.
CURRENT=$(aws ecs describe-express-gateway-service --service-arn "$SERVICE" \
  --query 'service.activeConfigurations[0].primaryContainer' --output json)
if [ "$(printf '%s' "$CURRENT" | jq -r '.environment[] | select(.name=="RESIDENT_PORTAL_URL") | .value')" != "$URL" ]; then
  NEXT=$(printf '%s' "$CURRENT" | jq -c --arg url "$URL" \
    '.environment = ([.environment[] | select(.name != "RESIDENT_PORTAL_URL")] + [{name: "RESIDENT_PORTAL_URL", value: $url}])')
  aws ecs update-express-gateway-service --service-arn "$SERVICE" --primary-container "$NEXT" \
    --query 'service.status.statusCode' --output text
  echo "The console is restarting with the portal's address (about 10 minutes, without downtime)."
fi
echo "Resident portal: $URL"
