#!/bin/sh
# Starts the resident portal's demo (docs/real-estate/TENANT_PORTAL.md "The demo on AWS"): a
# PostgreSQL of its own inside this container, made-up data, and the app in demo mode. It knows
# nothing of the real database. A restart begins again with fresh made-up data.
#   DEMO_ACCESS_PASSWORD  opens the site, and signs in as the manager (manager@example.com)
set -eu
: "${DEMO_ACCESS_PASSWORD:?DEMO_ACCESS_PASSWORD is not set}"
random() { node -e 'process.stdout.write(require("crypto").randomBytes(24).toString("hex"))'; }

DATA=/var/lib/postgresql/portal-demo
rm -rf "$DATA"
OWNER=$(random)
(umask 077; printf '%s' "$OWNER" > /tmp/owner)
initdb -D "$DATA" -U sai_owner --auth=scram-sha-256 --pwfile=/tmp/owner >/dev/null
rm -f /tmp/owner
pg_ctl -D "$DATA" -w -l /tmp/postgres.log -o "-c listen_addresses=127.0.0.1 -c shared_buffers=64MB -c max_connections=30" start >/dev/null
PGPASSWORD="$OWNER" createdb -h 127.0.0.1 -U sai_owner sai_portal_demo

export DATABASE_OWNER_URL="postgres://sai_owner:$OWNER@127.0.0.1:5432/sai_portal_demo"
export DEMO_MODE=true DEMO_BUSINESS=sare DEMO_ACCOUNTS="manager@example.com|Morgan Manager|gm|$DEMO_ACCESS_PASSWORD"
export RESIDENT_PORTAL_ENVIRONMENT=sandbox RESIDENT_PORTAL_DEMO=true RENT_PAYMENTS_PROVIDER=simulator
export FILE_STORAGE_DIR=/tmp/storage DATABASE_POOL_MAX=8
LINK_SIGNING_SECRET=$(random); export LINK_SIGNING_SECRET

echo "Preparing the made-up data..."
npx tsx scripts/demo-prepare.ts
npx tsx scripts/portal-demo-hosted.ts
echo "Starting the portal demo on port ${PORT:-3000}..."
exec npx next start -H 0.0.0.0 -p "${PORT:-3000}"
