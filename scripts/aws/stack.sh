#!/bin/sh
# Creates or updates the CloudFormation stack "sai-console" from infra/aws/console.yaml.
# Run signed in as an admin (aws sso login --profile sai). Prints no secret values.
#   CONSOLE_URL=https://... scripts/aws/stack.sh   (once the console has its address: turns on the scheduler)
#   SITE_DOMAIN=hiredhandsmoving.com scripts/aws/stack.sh   (1: DNS zone, still pointing at Shopify)
#   SITE_CERTIFICATE=true scripts/aws/stack.sh           (2: after GoDaddy uses the zone's nameservers)
#   SITE_LIVE=true scripts/aws/stack.sh                  (3: switch day; SITE_LIVE=false goes back)
# Customer links' address (docs/aws.md "Customer links' address"), kept unless given again:
#   PAY_DOMAIN=pay.hiredhandsmoving.com PAY_CERTIFICATE_ARN=arn:… PAY_VALIDATION_NAME=_x.pay… PAY_VALIDATION_VALUE=_y.acm-validations.aws. scripts/aws/stack.sh
# The console's own address (docs/aws.md "The console's address"; scripts/aws/console-domain.sh runs this):
#   CONSOLE_DOMAIN=console.studentagencies.com CONSOLE_CERTIFICATE_ARN=arn:… scripts/aws/stack.sh
set -eu
export AWS_PROFILE="${AWS_PROFILE:-sai}" AWS_REGION="${AWS_REGION:-us-east-1}"
cd "$(dirname "$0")/../.."

VPC=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)
# Default subnets, except us-east-1e (it lacks most current instance types).
SUBNETS=$(aws ec2 describe-subnets --filters Name=vpc-id,Values="$VPC" Name=default-for-az,Values=true \
  --query "Subnets[?AvailabilityZone!='us-east-1e'].SubnetId" --output text | tr '\t' ',')
OIDC=true
aws iam list-open-id-connect-providers --output text | grep -q token.actions.githubusercontent.com && OIDC=false
# Keep the provider if this stack already created it.
if aws cloudformation describe-stack-resource --stack-name sai-console --logical-resource-id GitHubOidcProvider >/dev/null 2>&1; then OIDC=true; fi
# Keep the console's address (and so the scheduler) unless a new one is given.
if [ -z "${CONSOLE_URL:-}" ]; then
  CONSOLE_URL=$(aws cloudformation describe-stacks --stack-name sai-console \
    --query "Stacks[0].Parameters[?ParameterKey=='ConsoleUrl'].ParameterValue" --output text 2>/dev/null || true)
  [ "$CONSOLE_URL" = None ] && CONSOLE_URL=
fi

# The website's domain steps (docs/aws.md "The website's own domain"): kept unless given again.
previous() {
  v=$(aws cloudformation describe-stacks --stack-name sai-console \
    --query "Stacks[0].Parameters[?ParameterKey=='$1'].ParameterValue" --output text 2>/dev/null || true)
  [ "$v" = None ] && v=
  printf '%s' "$v"
}
SITE_DOMAIN="${SITE_DOMAIN:-$(previous SiteDomain)}"
SITE_CERTIFICATE="${SITE_CERTIFICATE:-$(previous SiteCertificate)}"
SITE_LIVE="${SITE_LIVE:-$(previous SiteLive)}"
PAY_DOMAIN="${PAY_DOMAIN:-$(previous PayDomain)}"
PAY_CERTIFICATE_ARN="${PAY_CERTIFICATE_ARN:-$(previous PayCertificateArn)}"
PAY_VALIDATION_NAME="${PAY_VALIDATION_NAME:-$(previous PayValidationName)}"
PAY_VALIDATION_VALUE="${PAY_VALIDATION_VALUE:-$(previous PayValidationValue)}"
CONSOLE_DOMAIN="${CONSOLE_DOMAIN:-$(previous ConsoleDomain)}"
CONSOLE_CERTIFICATE_ARN="${CONSOLE_CERTIFICATE_ARN:-$(previous ConsoleCertificateArn)}"

aws cloudformation deploy \
  --stack-name sai-console \
  --template-file infra/aws/console.yaml \
  --capabilities CAPABILITY_NAMED_IAM \
  --no-fail-on-empty-changeset \
  --parameter-overrides VpcId="$VPC" SubnetIds="$SUBNETS" CreateGitHubOidcProvider="$OIDC" GitHubRepo="sai-cto@42077112/sai-platform@1452250496" ConsoleUrl="${CONSOLE_URL:-}" \
    SiteDomain="$SITE_DOMAIN" SiteCertificate="${SITE_CERTIFICATE:-false}" SiteLive="${SITE_LIVE:-false}" \
    PayDomain="$PAY_DOMAIN" PayCertificateArn="$PAY_CERTIFICATE_ARN" PayValidationName="$PAY_VALIDATION_NAME" PayValidationValue="$PAY_VALIDATION_VALUE" \
    ConsoleDomain="$CONSOLE_DOMAIN" ConsoleCertificateArn="$CONSOLE_CERTIFICATE_ARN" \
  --tags project=sai-console

aws cloudformation describe-stacks --stack-name sai-console --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output text
