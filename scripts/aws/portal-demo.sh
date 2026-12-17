#!/bin/sh
# The resident portal's demo on AWS, for the managers to try (docs/real-estate/TENANT_PORTAL.md).
# Made-up data in a container of its own; the console, its database and main are not touched.
#   aws sso login --profile sai
#   sh scripts/aws/portal-demo.sh         builds the last commit, puts it online, prints the link
#   sh scripts/aws/portal-demo.sh down    removes all of it
# About $18 a month while it is up (0.5 vCPU, 1 GB, one public address); it shares the console's
# load balancer. Every deploy or restart starts again with fresh made-up data.
set -eu
. "$(dirname "$0")/lib.sh"
cd "$(dirname "$0")/../.."
STACK=sai-portal-demo
demo() { aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
service() { aws ecs describe-services --cluster default --services "$STACK" --query 'services[?status==`ACTIVE`].serviceArn' --output text 2>/dev/null || true; }

if [ "${1:-}" = down ]; then
  ARN=$(service)
  if [ -n "$ARN" ]; then
    aws ecs delete-express-gateway-service --service-arn "$ARN" --query 'service.status.statusCode' --output text
    aws ecs wait services-inactive --cluster default --services "$STACK"
  fi
  aws cloudformation delete-stack --stack-name "$STACK"
  aws cloudformation wait stack-delete-complete --stack-name "$STACK"
  echo "The portal demo is gone."
  exit 0
fi

VPC=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)
aws cloudformation deploy --stack-name "$STACK" --template-file infra/aws/portal-demo.yaml \
  --capabilities CAPABILITY_NAMED_IAM --no-fail-on-empty-changeset --parameter-overrides VpcId="$VPC" --tags project=sai-portal-demo

[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "Commit your changes first: only committed files are deployed."; exit 1; }
REPO=$(demo ImagesUri)
IMAGE="$REPO:$(git rev-parse --short HEAD)"
aws ecr get-login-password | docker login --username AWS --password-stdin "${REPO%%/*}" >/dev/null
# Only what is committed goes in: this folder may also hold real exports that git ignores.
git archive HEAD | docker build --platform linux/arm64 -f infra/aws/portal-demo.Dockerfile -t "$IMAGE" -
docker push -q "$IMAGE"

CONTAINER=$(IMAGE="$IMAGE" LOGS="$(demo LogGroupName)" PASSWORD="$(demo AccessPasswordArn)" node -e '
const e = process.env;
process.stdout.write(JSON.stringify({
  image: e.IMAGE, containerPort: 3000,
  awsLogsConfiguration: { logGroup: e.LOGS, logStreamPrefix: "demo" },
  secrets: [{ name: "DEMO_ACCESS_PASSWORD", valueFrom: e.PASSWORD }],
}));')
NETWORK="securityGroups=$(demo SecurityGroupId),subnets=$(subnets)"
ensure_cluster
ARN=$(service)
if [ -z "$ARN" ]; then
  ARN=$(aws ecs create-express-gateway-service --cluster default --service-name "$STACK" \
    --execution-role-arn "$(demo ExecutionRoleArn)" --infrastructure-role-arn "$(out ExpressInfrastructureRoleArn)" \
    --health-check-path /api/health --cpu 512 --memory 1024 --cpu-architecture ARM64 \
    --scaling-target minTaskCount=1,maxTaskCount=1 --network-configuration "$NETWORK" \
    --primary-container "$CONTAINER" --tags key=project,value=sai-portal-demo --query 'service.serviceArn' --output text)
else
  aws ecs update-express-gateway-service --service-arn "$ARN" --primary-container "$CONTAINER" --query 'service.status.statusCode' --output text
fi
URL=$(aws ecs describe-express-gateway-service --service-arn "$ARN" --query 'service.activeConfigurations[0].ingressPaths[0].endpoint' --output text)
URL="https://${URL#https://}"
echo "Starting (about 5 to 12 minutes)."
echo "Residents: $URL/resident"
echo "Managers:  $URL/console/sare/sandbox/app   (manager@example.com)"
echo "Password:  aws --profile sai secretsmanager get-secret-value --secret-id sai/portal-demo/access-password --query SecretString --output text"
