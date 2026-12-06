#!/bin/sh
# Loads the AppFolio report exports (data/appfolio-raw/*.csv, scrubbed first by
# `npm run sare:scrub`) into the AWS database's Real Estate live data, with the guarded importer
# (scripts/sare-import/index.ts --target pilot), then checks the app's numbers against AppFolio's
# own totals (scripts/sare-import/verify.ts --target pilot).
#   scripts/aws/import-sare.sh [path/to/data/appfolio-raw]
#
# Same steps as import-movegistics.sh: an RDS snapshot first (restore it to undo), the export goes
# to the private transfer bucket, a one-off task (the console image, inside the VPC) runs the
# importer, the upload is deleted. It writes only Real Estate rows (sare_* tables and Real Estate's
# own rows in customers). Re-running updates records, never duplicates. Prints counts only, no names.
# Only the CSV files are uploaded.
set -eu
. "$(dirname "$0")/lib.sh"
DIR="${1:-data/appfolio-raw}"
[ -f "$DIR/unit_directory.csv" ] || { echo "No AppFolio exports in $DIR (expected unit_directory.csv and the others)."; exit 1; }
python3 -I scripts/sare-import/scrub.py "$DIR"

BUCKET=$(out TransferBucketName)
KEY="import/$(date -u +%Y%m%dT%H%M%SZ)-sare.tgz"
TMP=$(mktemp -d); LOG="$TMP/log"; trap 'rm -rf "$TMP"' EXIT
(cd "$DIR" && COPYFILE_DISABLE=1 tar -czf "$TMP/b.tgz" --no-mac-metadata --no-xattrs ./*.csv 2>/dev/null || tar -czf "$TMP/b.tgz" ./*.csv)
aws s3 cp --only-show-errors --sse AES256 "$TMP/b.tgz" "s3://$BUCKET/$KEY"
URL=$(aws s3 presign "s3://$BUCKET/$KEY" --expires-in 900)
IMAGE=$(aws ecs describe-express-gateway-service \
  --service-arn "arn:aws:ecs:$AWS_REGION:$(aws sts get-caller-identity --query Account --output text):service/default/sai-console" \
  --query 'service.activeConfigurations[0].primaryContainer.image' --output text)
HOST=$(out DatabaseHost)

SNAP="sai-console-before-sare-import-$(date -u +%Y%m%d-%H%M%S)"
aws rds create-db-snapshot --db-instance-identifier sai-console --db-snapshot-identifier "$SNAP" >/dev/null
echo "Snapshot $SNAP: waiting for it to finish..."
aws rds wait db-snapshot-available --db-snapshot-identifier "$SNAP"

ensure_cluster
FAMILY=sai-sare-import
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
  "environment": [{"name": "DB_HOST", "value": "$HOST"}, {"name": "NODE_OPTIONS", "value": "--max-old-space-size=3072"}],
  "secrets": [{"name": "DB_PASSWORD", "valueFrom": "$(out DatabaseOwnerSecretArn):password::"}],
  "command": ["sh", "-c", "set -e; mkdir -p data/appfolio-raw; node -e \"fetch(process.env.EXPORTS_URL).then(r=>{if(!r.ok)throw new Error('download '+r.status);return r.arrayBuffer()}).then(b=>require('fs').writeFileSync('/tmp/b.tgz',Buffer.from(b)))\"; tar -xzf /tmp/b.tgz -C data/appfolio-raw; rm -f /tmp/b.tgz; node -e \"const e=process.env;const u=new URL('postgresql://x');u.hostname=e.DB_HOST;u.port='5432';u.username='sai_owner';u.password=e.DB_PASSWORD;u.pathname='/sai';u.searchParams.set('sslmode','verify-full');require('fs').writeFileSync('.env.pilot','DATABASE_OWNER_URL='+u+'\\\\n',{mode:0o600})\"; unset DB_PASSWORD; npx tsx scripts/sare-import/index.ts --target pilot --confirm-host \"\$DB_HOST\"; echo ===VERIFY===; npx tsx scripts/sare-import/verify.ts --target pilot --confirm-host \"\$DB_HOST\"; rm -f .env.pilot"],
  "logConfiguration": {"logDriver": "awslogs", "options": {"awslogs-group": "$(out LogGroupName)", "awslogs-region": "$AWS_REGION", "awslogs-stream-prefix": "import"}}
}]
JSON
)" >/dev/null

TASK=$(aws ecs run-task --cluster default --launch-type FARGATE --task-definition "$FAMILY" \
  --network-configuration "awsvpcConfiguration={subnets=[$(subnets)],securityGroups=[$(out AppSecurityGroupId)],assignPublicIp=ENABLED}" \
  --overrides "{\"containerOverrides\":[{\"name\":\"import\",\"environment\":[{\"name\":\"EXPORTS_URL\",\"value\":\"$URL\"}]}]}" \
  --query 'tasks[0].taskArn' --output text)
echo "Import task started: ${TASK##*/} (about 5-15 minutes)"
aws ecs wait tasks-stopped --cluster default --tasks "$TASK" || aws ecs wait tasks-stopped --cluster default --tasks "$TASK"
CODE=$(aws ecs describe-tasks --cluster default --tasks "$TASK" --query 'tasks[0].containers[0].exitCode' --output text)
aws logs get-log-events --log-group-name "$(out LogGroupName)" --log-stream-name "import/import/${TASK##*/}" \
  --start-from-head --query 'events[].message' --output json \
  | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>process.stdout.write(JSON.parse(d).join("\n")+"\n"))' > "$LOG"
grep -v -e "npm notice" -e "^tar: Ignoring unknown extended header" "$LOG"
aws s3 rm --only-show-errors "s3://$BUCKET/$KEY"
echo "Snapshot taken before the import (restore it into a new instance to undo): $SNAP"
echo "Exit code: $CODE"
[ "$CODE" = 0 ]
