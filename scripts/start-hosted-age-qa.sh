#!/usr/bin/env bash
set -euo pipefail
# No external database URL or production secrets are used. Each container starts
# with a new disposable PostgreSQL instance bound only to its own loopback.
if [[ "${VANTA_HOSTED_AGE_QA:-}" != true || ! "${VANTA_AGE_QA_ACCESS_CODE:-}" =~ ^[a-f0-9]{64}$ ]]; then
  echo 'Hosted QA locked: configure a separate random 64-character hex access code.'
  exit 1
fi
export PGDATA="$(mktemp -d /tmp/vanta-age-qa-db.XXXXXXXX)"
export VANTA_AGE_QA_DATABASE_URL=postgresql://qa@127.0.0.1:5432/vanta_age_android_test
initdb -D "$PGDATA" -U qa --auth=trust >/dev/null
pg_ctl -D "$PGDATA" -o "-h 127.0.0.1 -p 5432 -k /tmp" -w start >/dev/null
createdb -h 127.0.0.1 -U qa vanta_age_android_test
cleanup() { pg_ctl -D "$PGDATA" -m fast -w stop >/dev/null || true; }
trap cleanup EXIT
./backend/node_modules/.bin/ts-node --project backend/tsconfig.json --transpile-only backend/scripts/age-review-android-qa.ts &
pid=$!
trap 'kill -TERM "$pid" 2>/dev/null || true; wait "$pid" || true' TERM INT
wait "$pid"
