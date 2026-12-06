#!/bin/sh
# Gives the console its own address, e.g. console.studentagencies.com (docs/aws.md "The console's
# address"). Run it, do what it says at GoDaddy, and run it again, until it says "Done". Each run
# picks up where the last one stopped; running it again when everything is done changes nothing.
#
#   aws sso login --profile sai
#   scripts/aws/console-domain.sh console.studentagencies.com
#
# Steps: 1. a certificate for the address (you add its check record at GoDaddy);
#        2. CloudFront with that address in front of the console (you add one CNAME at GoDaddy);
#        3. once https://<address> answers: you add the sign-in return address in Microsoft Entra,
#           then the console switches to the new address and the old one sends people there.
# The domain's DNS stays at GoDaddy; only two records are added there. Email is not affected.
set -eu
. "$(dirname "$0")/lib.sh"
cd "$(dirname "$0")/../.."
DOMAIN=$(printf '%s' "${1:-}" | tr 'A-Z' 'a-z')
case "$DOMAIN" in
  *.*.*) ;;
  *) echo "Usage: scripts/aws/console-domain.sh console.studentagencies.com"; exit 1 ;;
esac
APEX=${DOMAIN#*.}       # studentagencies.com
LABEL=${DOMAIN%%.*}     # console
[ -f .env.aws ] || { echo "Missing .env.aws (plain settings). See docs/aws.md."; exit 1; }

godaddy() {
  echo "  At GoDaddy: sign in > My Products > $APEX > DNS > Add New Record:"
  echo "    Type:  CNAME"
  echo "    Name:  $1"
  echo "    Value: $2"
  echo "    TTL:   1 hour (the default is fine)"
  echo "  Save. Change nothing else (your email records stay as they are)."
}

# ---------- 1. The certificate (AWS Certificate Manager, us-east-1, checked through DNS) ----------
ARN=$(aws acm list-certificates --region us-east-1 --certificate-statuses PENDING_VALIDATION ISSUED \
  --query "CertificateSummaryList[?DomainName=='$DOMAIN'].CertificateArn | [0]" --output text)
if [ -z "$ARN" ] || [ "$ARN" = None ]; then
  echo "Requesting a certificate for $DOMAIN ..."
  ARN=$(aws acm request-certificate --region us-east-1 --domain-name "$DOMAIN" --validation-method DNS \
    --tags Key=project,Value=sai-console --query CertificateArn --output text)
fi
STATUS=$(aws acm describe-certificate --region us-east-1 --certificate-arn "$ARN" --query Certificate.Status --output text)
if [ "$STATUS" != ISSUED ]; then
  NAME=None; tries=0
  while [ "$NAME" = None ] && [ $tries -lt 12 ]; do # ACM takes a few seconds to show the check record
    NAME=$(aws acm describe-certificate --region us-east-1 --certificate-arn "$ARN" \
      --query 'Certificate.DomainValidationOptions[0].ResourceRecord.Name' --output text)
    [ "$NAME" = None ] && sleep 5
    tries=$((tries + 1))
  done
  VALUE=$(aws acm describe-certificate --region us-east-1 --certificate-arn "$ARN" \
    --query 'Certificate.DomainValidationOptions[0].ResourceRecord.Value' --output text)
  NAME=${NAME%.}; VALUE=${VALUE%.}
  echo
  echo "STEP 1 of 3: prove to AWS that we own $DOMAIN (certificate: $STATUS)."
  godaddy "${NAME%.$APEX}" "$VALUE"
  echo "  (GoDaddy adds .$APEX to the name by itself.)"
  echo "  AWS checks every few minutes; it usually takes 5 to 30 minutes after saving."
  echo "  Then run this again: scripts/aws/console-domain.sh $DOMAIN"
  exit 0
fi
echo "1. Certificate for $DOMAIN: issued."

# ---------- 2. CloudFront with the address, in front of the same console ----------
previous() {
  v=$(aws cloudformation describe-stacks --stack-name sai-console \
    --query "Stacks[0].Parameters[?ParameterKey=='$1'].ParameterValue" --output text 2>/dev/null || true)
  [ "$v" = None ] && v=
  printf '%s' "$v"
}
if [ -z "$(previous ConsoleUrl)" ]; then
  echo "The stack has no ConsoleUrl (the ECS endpoint). Run CONSOLE_URL=https://<endpoint> scripts/aws/stack.sh first."
  exit 1
fi
if [ "$(previous ConsoleDomain)" != "$DOMAIN" ] || [ "$(previous ConsoleCertificateArn)" != "$ARN" ]; then
  echo "Adding $DOMAIN to the stack (CloudFront takes 5 to 15 minutes) ..."
  CONSOLE_DOMAIN="$DOMAIN" CONSOLE_CERTIFICATE_ARN="$ARN" sh scripts/aws/stack.sh >/dev/null
fi
CF=$(out ConsoleDistributionDomain)
echo "2. CloudFront for $DOMAIN: $CF"

if ! curl -fsS --max-time 15 "https://$DOMAIN/api/health" >/dev/null 2>&1; then
  echo
  echo "STEP 2 of 3: point $DOMAIN at the console."
  godaddy "$LABEL" "$CF"
  echo "  It usually works 5 to 30 minutes after saving."
  echo "  Then run this again: scripts/aws/console-domain.sh $DOMAIN"
  exit 0
fi
echo "   https://$DOMAIN answers."

# ---------- 3. Switch the console to its new address ----------
CURRENT=$(sed -n 's/^APP_URL=//p' .env.aws | tail -1 | tr -d '"'"'")
if [ "$CURRENT" != "https://$DOMAIN" ]; then
  CLIENT=$(sed -n 's/^MICROSOFT_CLIENT_ID=//p' .env.aws | tail -1 | tr -d '"'"'")
  echo
  echo "STEP 3 of 3: Microsoft sign-in must accept the new address. In a browser:"
  echo "  1. Go to https://entra.microsoft.com and sign in as an admin."
  echo "  2. Applications > App registrations > All applications > the app whose"
  echo "     Application (client) ID is ${CLIENT:-in .env.aws as MICROSOFT_CLIENT_ID}."
  echo "  3. Authentication > under Web > Redirect URIs > Add URI:"
  echo "       https://$DOMAIN/api/auth/microsoft/callback"
  echo "     Keep the old one. Save at the bottom."
  printf "Type yes once it is saved (anything else stops here): "
  read -r answer
  [ "$answer" = yes ] || { echo "Stopped. Nothing changed; run this again when ready."; exit 0; }
  if grep -q '^APP_URL=' .env.aws; then
    sed -i.bak "s#^APP_URL=.*#APP_URL=https://$DOMAIN#" .env.aws && rm -f .env.aws.bak
  else
    printf '\nAPP_URL=https://%s\n' "$DOMAIN" >> .env.aws
  fi
  echo "Saved APP_URL=https://$DOMAIN in .env.aws (it was ${CURRENT:-not set})."
fi

SERVICE="arn:aws:ecs:$AWS_REGION:$(aws sts get-caller-identity --query Account --output text):service/default/sai-console"
IMAGE=$(aws ecs describe-express-gateway-service --service-arn "$SERVICE" \
  --query 'service.activeConfigurations[0].primaryContainer.image' --output text)
RUNNING_URL=$(aws ecs describe-express-gateway-service --service-arn "$SERVICE" \
  --query "service.activeConfigurations[0].primaryContainer.environment[?name=='APP_URL'].value | [0]" --output text)
if [ "$RUNNING_URL" != "https://$DOMAIN" ]; then
  echo "Updating the console's settings (same version: ${IMAGE##*:}) ..."
  sh scripts/aws/console-service.sh "${IMAGE##*:}"
  echo "Waiting for the new settings to be live (about 10 minutes) ..."
  deadline=$(( $(date +%s) + 1800 ))
  while :; do
    state=$(aws ecs describe-services --cluster default --services sai-console \
      --query 'services[0].[length(deployments), deployments[?status==`PRIMARY`] | [0].rolloutState]' --output text | tr '\t' ' ')
    case "$state" in
      "1 COMPLETED") break ;;
      *FAILED*) echo "ECS reports the rollout failed. The old settings stay live. ECS console > sai-console > Deployments."; exit 1 ;;
    esac
    [ "$(date +%s)" -ge "$deadline" ] && { echo "Still rolling out after 30 minutes; check ECS > sai-console > Deployments."; exit 1; }
    sleep 20
  done
fi

OLD=$(aws ecs describe-express-gateway-service --service-arn "$SERVICE" \
  --query 'service.activeConfigurations[0].ingressPaths[0].endpoint' --output text)
OLD="https://${OLD#https://}"
LOCATION=$(curl -sS -o /dev/null -w '%{redirect_url}' --max-time 15 "$OLD/console" || true)
echo
if [ "$LOCATION" = "https://$DOMAIN/console" ]; then
  echo "Done. The console is at https://$DOMAIN, and $OLD sends people there."
else
  echo "The console is at https://$DOMAIN, but $OLD/console did not send people there yet"
  echo "(it went to: ${LOCATION:-nowhere}). Wait a few minutes and run this again."
fi
