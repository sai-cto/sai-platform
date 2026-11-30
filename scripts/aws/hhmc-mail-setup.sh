#!/bin/sh
# Switches on HHMC's customer emails through Microsoft 365 on AWS (docs/hhmc-emails.md), once:
#   scripts/aws/hhmc-mail-setup.sh <client-id of the "SAI HHMC Mail" Entra app> <test inbox>
# The test inbox is the ONLY address Test mode ever emails (kept in .env.aws, not in git).
# Run signed in as an admin (aws sso login --profile sai). It
#   1. lets the console read sai/console/hhmc-mail-* (CloudFormation: infra/aws/console.yaml),
#   2. asks for the app's client secret WITHOUT echoing it and saves it in Secrets Manager,
#   3. records the client id in .env.aws and restarts the console on its current image.
# Nothing secret is printed or passed on the command line. Live customers are still NOT emailed
# until a manager switches on Settings › "Email customers from Live"; Test mode sends only to
# the test inbox.
set -eu
export AWS_PROFILE="${AWS_PROFILE:-sai}" AWS_REGION="${AWS_REGION:-us-east-1}"
CLIENT_ID="${1:?usage: hhmc-mail-setup.sh <client-id> <test inbox>}"
TEST_INBOX="${2:?usage: hhmc-mail-setup.sh <client-id> <test inbox>}"
echo "$TEST_INBOX" | grep -Eq '^[^@ ]+@[^@ ]+\.[^@ ]+$' || { echo "That is not an email address."; exit 1; }
echo "$CLIENT_ID" | grep -Eq '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' || { echo "That is not an app (client) id."; exit 1; }
cd "$(dirname "$0")/../.."
[ -f .env.aws ] || { echo "Missing .env.aws (plain settings). See docs/aws.md."; exit 1; }

echo "1/3 Letting the console read its mail secret (CloudFormation)..."
scripts/aws/stack.sh

echo "2/3 The client secret (Entra › App registrations › SAI HHMC Mail › Certificates & secrets)."
scripts/aws/set-secret.sh hhmc-mail-client-secret

echo "3/3 Restarting the console with Microsoft 365 email on..."
set_env() {
  if grep -q "^$1=" .env.aws; then
    sed -i.bak "s|^$1=.*|$1=$2|" .env.aws && rm -f .env.aws.bak
  else
    printf '\n%s=%s\n' "$1" "$2" >> .env.aws
  fi
}
set_env HHMC_MAIL_CLIENT_ID "$CLIENT_ID"
set_env HHMC_TEST_EMAIL_TO "$TEST_INBOX"
IMAGE=$(aws ecs describe-express-gateway-service \
  --service-arn "arn:aws:ecs:$AWS_REGION:$(aws sts get-caller-identity --query Account --output text):service/default/sai-console" \
  --query 'service.activeConfigurations[0].primaryContainer.image' --output text)
scripts/aws/console-service.sh "${IMAGE##*:}"
echo "Done. The new settings are live once the service is stable (a few minutes)."
