#!/bin/sh
# Connects Real Estate's mailbox through Microsoft 365 on AWS (docs/real-estate/EMAIL.md), once:
#   scripts/aws/sare-mail-setup.sh <client-id of the "SAI Real Estate Mail" Entra app> <mailbox it sends as>
# Run signed in as an admin (aws sso login --profile sai). It
#   1. lets the console read sai/console/sare-mail-* (CloudFormation: infra/aws/console.yaml),
#   2. asks for the app's client secret WITHOUT echoing it and saves it in Secrets Manager,
#   3. records the client id and the mailbox in .env.aws and restarts the console on its current image.
# Residents are still NOT emailed: that needs SARE_MAIL_RESIDENTS=true in .env.aws (CTO approval).
# Until then only the addresses in EMAIL_ALLOWED_RECIPIENTS get email.
set -eu
export AWS_PROFILE="${AWS_PROFILE:-sai}" AWS_REGION="${AWS_REGION:-us-east-1}"
USAGE='usage: sare-mail-setup.sh CLIENT_ID MAILBOX'
CLIENT_ID="${1:?$USAGE}"
MAILBOX="${2:?$USAGE}"
echo "$MAILBOX" | grep -Eq '^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]+$' || { echo "That is not an email address."; exit 1; }
echo "$CLIENT_ID" | grep -Eq '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' || { echo "That is not an app (client) id."; exit 1; }
cd "$(dirname "$0")/../.."
[ -f .env.aws ] || { echo "Missing .env.aws (plain settings). See docs/aws.md."; exit 1; }

echo "1/3 Letting the console read its mail secret (CloudFormation)..."
scripts/aws/stack.sh

echo "2/3 The client secret (Entra > App registrations > SAI Real Estate Mail > Certificates & secrets)."
scripts/aws/set-secret.sh sare-mail-client-secret

echo "3/3 Restarting the console with the mailbox connected..."
set_env() {
  if grep -q "^$1=" .env.aws; then
    sed -i.bak "s|^$1=.*|$1=$2|" .env.aws && rm -f .env.aws.bak
  else
    printf '\n%s=%s\n' "$1" "$2" >> .env.aws
  fi
}
set_env SARE_MAIL_CLIENT_ID "$CLIENT_ID"
set_env SARE_MAIL_FROM "$MAILBOX"
IMAGE=$(aws ecs describe-express-gateway-service \
  --service-arn "arn:aws:ecs:$AWS_REGION:$(aws sts get-caller-identity --query Account --output text):service/default/sai-console" \
  --query 'service.activeConfigurations[0].primaryContainer.image' --output text)
scripts/aws/console-service.sh "${IMAGE##*:}"
echo "Done. Once the service is stable: Real Estate > Resident portal > Who can sign in > Send me a test email."
