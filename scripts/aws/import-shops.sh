#!/bin/sh
# Loads Shopify's CSV exports of Cornell Bigger Beds and Big Red Mailroom into the AWS database's Live
# data, and made-up data into their Test mode, then compares the totals (scripts/shop-import/index.ts).
#   scripts/aws/import-shops.sh path/to/folder                the folder: <cbb|brm>-customers*.csv, <cbb|brm>-orders*.csv
#   scripts/aws/import-shops.sh path/to/folder --test-data    also refills both Test modes
#
# Same steps as import-sare.sh: an RDS snapshot first (restore it to undo), the files go to the private
# transfer bucket, a one-off task (the console image, inside the VPC) runs the importer, the upload is
# deleted. Running it again adds nothing twice. Prints counts only, no names. The importer travels with
# the files, so it can run before its own version is deployed.
set -eu
. "$(dirname "$0")/lib.sh"
DIR="${1:?usage: import-shops.sh <folder> [--test-data]}"
FLAGS=""; [ "${2:-}" = --test-data ] && FLAGS="--test-data"
ls "$DIR"/cbb-orders*.csv "$DIR"/brm-orders*.csv >/dev/null || { echo "No cbb-orders*.csv and brm-orders*.csv in $DIR."; exit 1; }
DIR=$(cd "$DIR" && pwd)
cd "$(dirname "$0")/../.."

BUCKET=$(out TransferBucketName)
KEY="import/$(date -u +%Y%m%dT%H%M%SZ)-shops.tgz"
# Streamed, so no second copy of the files is left on this computer. $DIR/code, if there is one, is laid
# over the console's code for this run only.
CODE_FILES="scripts/shop-import/index.ts src/modules/_shared/shop/csv.ts src/modules/_shared/shop/sync.ts src/modules/_shared/shop/types.ts src/modules/_shared/campus/dorms.ts"
REPO=$(pwd)
DATA_FILES=$(cd "$DIR" && ls cbb-*.csv brm-*.csv)
EXTRA=""; [ -d "$DIR/code" ] && EXTRA="code"
# shellcheck disable=SC2086
COPYFILE_DISABLE=1 tar -czf - -C "$DIR" $DATA_FILES $EXTRA -C "$REPO" $CODE_FILES | aws s3 cp --only-show-errors --sse AES256 - "s3://$BUCKET/$KEY"
URL=$(aws s3 presign "s3://$BUCKET/$KEY" --expires-in 1800)
IMAGE=$(aws ecs describe-express-gateway-service \
  --service-arn "arn:aws:ecs:$AWS_REGION:$(aws sts get-caller-identity --query Account --output text):service/default/sai-console" \
  --query 'service.activeConfigurations[0].primaryContainer.image' --output text)
HOST=$(out DatabaseHost)

SNAP="sai-console-before-shops-import-$(date -u +%Y%m%d-%H%M%S)"
aws rds create-db-snapshot --db-instance-identifier sai-console --db-snapshot-identifier "$SNAP" >/dev/null
echo "Snapshot $SNAP: waiting for it to finish..."
aws rds wait db-snapshot-available --db-snapshot-identifier "$SNAP"

ensure_cluster
FAMILY=sai-shops-import
aws ecs register-task-definition --family "$FAMILY" \
  --requires-compatibilities FARGATE --network-mode awsvpc --cpu 1024 --memory 4096 \
  --runtime-platform cpuArchitecture=ARM64,operatingSystemFamily=LINUX \
  --execution-role-arn "$(out TaskExecutionRoleArn)" --task-role-arn "$(out TaskRoleArn)" \
  --container-definitions "$(cat <<JSON
[{
  "name": "import",
  "image": "$IMAGE",
  "user": "root",
  "essential": true,
  "environment": [{"name": "DB_HOST", "value": "$HOST"}, {"name": "FLAGS", "value": "$FLAGS"}, {"name": "FILE_STORAGE_BUCKET", "value": "$(out UploadsBucketName)"}],
  "secrets": [{"name": "DB_PASSWORD", "valueFrom": "$(out DatabaseOwnerSecretArn):password::"}],
  "command": ["sh", "-c", "set -e; mkdir -p /tmp/b; node -e \"fetch(process.env.EXPORTS_URL).then(r=>{if(!r.ok)throw new Error('download '+r.status);return r.arrayBuffer()}).then(b=>require('fs').writeFileSync('/tmp/b.tgz',Buffer.from(b)))\"; tar -xzf /tmp/b.tgz -C /tmp/b; cp -R /tmp/b/src /tmp/b/scripts /app/; if [ -d /tmp/b/code ]; then cp -R /tmp/b/code/. /app/; fi; node -e \"const e=process.env;const u=new URL('postgresql://x');u.hostname=e.DB_HOST;u.port='5432';u.username='sai_owner';u.password=e.DB_PASSWORD;u.pathname='/sai';u.searchParams.set('sslmode','verify-full');require('fs').writeFileSync('.env.pilot','DATABASE_OWNER_URL='+u+'\\\\n',{mode:0o600})\"; unset DB_PASSWORD; npx tsx scripts/shop-import/index.ts --target pilot --confirm-host \"\$DB_HOST\" --dir /tmp/b \$FLAGS"],
  "logConfiguration": {"logDriver": "awslogs", "options": {"awslogs-group": "$(out LogGroupName)", "awslogs-region": "$AWS_REGION", "awslogs-stream-prefix": "import"}}
}]
JSON
)" >/dev/null

TASK=$(aws ecs run-task --cluster default --launch-type FARGATE --task-definition "$FAMILY" \
  --network-configuration "awsvpcConfiguration={subnets=[$(subnets)],securityGroups=[$(out AppSecurityGroupId)],assignPublicIp=ENABLED}" \
  --overrides "{\"containerOverrides\":[{\"name\":\"import\",\"environment\":[{\"name\":\"EXPORTS_URL\",\"value\":\"$URL\"}]}]}" \
  --query 'tasks[0].taskArn' --output text)
echo "Import task started: ${TASK##*/} (a few minutes)"
aws ecs wait tasks-stopped --cluster default --tasks "$TASK" || aws ecs wait tasks-stopped --cluster default --tasks "$TASK"
EXIT=$(aws ecs describe-tasks --cluster default --tasks "$TASK" --query 'tasks[0].containers[0].exitCode' --output text)
aws logs get-log-events --log-group-name "$(out LogGroupName)" --log-stream-name "import/import/${TASK##*/}" \
  --start-from-head --query 'events[].message' --output text | tr '\t' '\n' | grep -v "npm notice" || true
aws s3 rm --only-show-errors "s3://$BUCKET/$KEY"
echo "Snapshot taken before the import (restore it into a new instance to undo): $SNAP"
echo "Exit code: $EXIT"
[ "$EXIT" = 0 ]
