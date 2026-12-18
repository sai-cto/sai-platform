#!/bin/sh
# The BRSS customer website on AWS (docs/brss/customer-site.md). Signed in: aws sso login --profile sai
#
#   scripts/aws/brss-site.sh                    makes its CloudFront address and serves the site there,
#                                               on the console's Test mode data. Again: changes nothing.
#   scripts/aws/brss-site.sh test-data          fills BRSS's Test mode with made-up data, once
#   scripts/aws/brss-site.sh set NAME=value     changes one of the switches listed below
#   scripts/aws/brss-site.sh domain www.bigredboxes.com
#                                               prepares the real address; each run says what is next.
#                                               The site moves only when you change its DNS record.
#
# The version that runs, and every other setting, stays as it is. The switches are also written to
# .env.aws when it is in this folder, so console-service.sh keeps them.
set -eu
. "$(dirname "$0")/lib.sh"
cd "$(dirname "$0")/../.."
STACK=sai-brss-site
SERVICE="arn:aws:ecs:$AWS_REGION:$(aws sts get-caller-identity --query Account --output text):service/default/sai-console"

container() {
  aws ecs describe-express-gateway-service --service-arn "$SERVICE" \
    --query 'service.activeConfigurations[0].primaryContainer' --output json
}
stack_value() { # Outputs|Parameters Output|Parameter NAME
  v=$(aws cloudformation describe-stacks --stack-name "$STACK" \
    --query "Stacks[0].$1[?$2Key=='$3'].$2Value | [0]" --output text 2>/dev/null || true)
  [ "$v" = None ] && v=
  printf '%s' "$v"
}
# Settings as NAME=value …; an empty value takes the setting away. Restarts the console if anything
# changed. Plain settings and references to secrets only: the secrets' values are not in here.
apply() {
  CURRENT=$(container)
  NEXT=$(printf '%s' "$CURRENT" | jq -c '
    ($ARGS.positional | map(capture("^(?<name>[A-Z_]+)=(?<value>.*)$"))) as $set
    | .environment = (([.environment[] | select(.name as $n | $set | all(.name != $n))] + [$set[] | select(.value != "")]) | sort_by(.name))' --args "$@")
  if [ "$(printf '%s' "$CURRENT" | jq -c '.environment | sort_by(.name)')" = "$(printf '%s' "$NEXT" | jq -c '.environment')" ]; then
    echo "The console already has these settings."
    return
  fi
  aws ecs update-express-gateway-service --service-arn "$SERVICE" --primary-container "$NEXT" \
    --query 'service.status.statusCode' --output text
  echo "The console is restarting with the new settings (about 10 minutes, without downtime)."
}
keep() { # NAME value: also in .env.aws, when this copy of the repository has one
  [ -f .env.aws ] || { echo "Note: no .env.aws in this folder. Add $1=$2 to yours, or console-service.sh will drop it."; return 0; }
  grep -v "^$1=" .env.aws > .env.aws.new || true
  printf '%s=%s\n' "$1" "$2" >> .env.aws.new
  chmod 600 .env.aws.new
  mv .env.aws.new .env.aws
}
deploy_stack() { # domain certificate
  ENDPOINT=$(aws ecs describe-express-gateway-service --service-arn "$SERVICE" \
    --query 'service.activeConfigurations[0].ingressPaths[0].endpoint' --output text)
  aws cloudformation deploy --stack-name "$STACK" --template-file infra/aws/brss-site.yaml --no-fail-on-empty-changeset \
    --parameter-overrides ConsoleHost="${ENDPOINT#https://}" SiteDomain="$1" CertificateArn="$2" --tags project=sai-console
}

case "${1:-}" in
  '')
    deploy_stack "$(stack_value Parameters Parameter SiteDomain)" "$(stack_value Parameters Parameter CertificateArn)"
    HOST=$(stack_value Outputs Output CloudFrontHost)
    HAS=$(container | jq -r '[.environment[].name, .secrets[].name] | join(" ")')
    set --
    case " $HAS " in *" CUSTOMER_SITE_URL "*) ;; *) set -- "$@" "CUSTOMER_SITE_URL=https://$HOST" ;; esac
    # Pretend cards until BRSS's Stripe test key is there (docs/brss/payments.md). Test data only.
    case " $HAS " in *" BRSS_STRIPE_SECRET_KEY "* | *" BRSS_CARD_PROCESSOR "*) ;; *) set -- "$@" "BRSS_CARD_PROCESSOR=simulator" ;; esac
    if [ $# -gt 0 ]; then apply "$@"; else echo "The console already serves the site."; fi
    echo "BRSS customer website: https://$HOST"
    ;;

  set)
    NAME="${2%%=*}"; VALUE="${2#*=}"
    case "$NAME=$VALUE" in
      # Whose data the site works on. live = real customers and real orders (CTO only).
      BRSS_SITE_ENVIRONMENT=live | BRSS_SITE_ENVIRONMENT=sandbox) ;;
      # Google Analytics, Ads and Tag Manager, as on bigredboxes.com (only counts with live data).
      BRSS_SITE_ANALYTICS=on | BRSS_SITE_ANALYTICS=off) ;;
      # Real cards on live data (CTO only; also needs the live Stripe secrets).
      BRSS_PAYMENTS_LIVE=true | BRSS_PAYMENTS_LIVE=false) ;;
      # Lets emails reach customers (CTO only; also needs the managers' Settings switch).
      BRSS_MAIL_CUSTOMERS=on | BRSS_MAIL_CUSTOMERS=off) ;;
      # Not secrets: the keys Stripe shows in every page that takes a card.
      BRSS_STRIPE_PUBLISHABLE_KEY=pk_test_* | BRSS_STRIPE_LIVE_PUBLISHABLE_KEY=pk_live_*) ;;
      *) echo "Not a setting or value this script changes: $NAME"; exit 1 ;;
    esac
    keep "$NAME" "$VALUE"
    apply "$NAME=$VALUE"
    ;;

  test-data)
    IMAGE=$(container | jq -r .image)
    ensure_cluster
    aws ecs register-task-definition --family sai-brss-site-test-data \
      --requires-compatibilities FARGATE --network-mode awsvpc --cpu 512 --memory 1024 \
      --runtime-platform cpuArchitecture=ARM64,operatingSystemFamily=LINUX \
      --execution-role-arn "$(out TaskExecutionRoleArn)" --task-role-arn "$(out TaskRoleArn)" \
      --container-definitions "$(cat <<JSON
[{
  "name": "seed", "image": "$IMAGE", "essential": true,
  "environment": [{"name": "DB_HOST", "value": "$(out DatabaseHost)"}, {"name": "PILOT_MODE", "value": "true"}],
  "secrets": [{"name": "DB_PASSWORD", "valueFrom": "$(out DatabaseOwnerSecretArn):password::"}],
  "command": ["sh", "-c", "DATABASE_OWNER_URL=\$(node -e \"const u=new URL('postgresql://localhost');u.hostname=process.env.DB_HOST;u.port='5432';u.username='sai_owner';u.password=process.env.DB_PASSWORD;u.pathname='/sai';u.searchParams.set('sslmode','verify-full');process.stdout.write(u.toString())\"); export DATABASE_OWNER_URL; unset DB_PASSWORD; npx tsx scripts/brss-site-test-data.ts"],
  "logConfiguration": {"logDriver": "awslogs", "options": {"awslogs-group": "$(out LogGroupName)", "awslogs-region": "$AWS_REGION", "awslogs-stream-prefix": "seed"}}
}]
JSON
)" >/dev/null
    TASK=$(aws ecs run-task --cluster default --launch-type FARGATE --task-definition sai-brss-site-test-data \
      --network-configuration "awsvpcConfiguration={subnets=[$(subnets)],securityGroups=[$(out AppSecurityGroupId)],assignPublicIp=ENABLED}" \
      --query 'tasks[0].taskArn' --output text)
    echo "Filling BRSS's Test mode (a minute or two)..."
    aws ecs wait tasks-stopped --cluster default --tasks "$TASK"
    aws logs get-log-events --log-group-name "$(out LogGroupName)" --log-stream-name "seed/seed/${TASK##*/}" \
      --start-from-head --query 'events[].message' --output text | tr '\t' '\n'
    [ "$(aws ecs describe-tasks --cluster default --tasks "$TASK" --query 'tasks[0].containers[0].exitCode' --output text)" = 0 ]
    ;;

  domain)
    DOMAIN=$(printf '%s' "${2:-}" | tr 'A-Z' 'a-z')
    case "$DOMAIN" in *.*.*) ;; *) echo "Usage: scripts/aws/brss-site.sh domain www.bigredboxes.com"; exit 1 ;; esac
    HOST=$(stack_value Outputs Output CloudFrontHost)
    [ -n "$HOST" ] || { echo "Run scripts/aws/brss-site.sh first."; exit 1; }
    ARN=$(aws acm list-certificates --certificate-statuses PENDING_VALIDATION ISSUED \
      --query "CertificateSummaryList[?DomainName=='$DOMAIN'].CertificateArn | [0]" --output text)
    if [ -z "$ARN" ] || [ "$ARN" = None ]; then
      ARN=$(aws acm request-certificate --domain-name "$DOMAIN" --validation-method DNS \
        --tags Key=project,Value=sai-console --query CertificateArn --output text)
      sleep 10 # the check record takes a few seconds to exist
    fi
    if [ "$(aws acm describe-certificate --certificate-arn "$ARN" --query Certificate.Status --output text)" != ISSUED ]; then
      echo "STEP 1 of 2: prove to AWS that we own $DOMAIN. At GoDaddy, in the DNS of ${DOMAIN#*.}, ADD:"
      aws acm describe-certificate --certificate-arn "$ARN" \
        --query 'Certificate.DomainValidationOptions[0].ResourceRecord.[Type,Name,Value]' --output text
      echo "Change nothing else: the old website stays up. Run this again 5 to 30 minutes later."
      exit 0
    fi
    [ "$(stack_value Parameters Parameter SiteDomain)" = "$DOMAIN" ] || deploy_stack "$DOMAIN" "$ARN"
    if [ "$(dig +short CNAME "$DOMAIN" | sed 's/\.$//')" != "$HOST" ]; then
      echo "STEP 2 of 2, on the day of the move: at GoDaddy, CHANGE the CNAME record of $DOMAIN to"
      echo "  $HOST"
      echo "Write down what it says today first (changing it back undoes the move). Then run this again."
      exit 0
    fi
    # Emails and links use the real address from now on; the first address sends people there.
    apply "CUSTOMER_SITE_URL=https://$DOMAIN" "CUSTOMER_SITE_ALSO=$HOST"
    echo "Done: https://$DOMAIN"
    ;;

  *) echo "Usage: scripts/aws/brss-site.sh [test-data | set NAME=value | domain www.bigredboxes.com]"; exit 1 ;;
esac
