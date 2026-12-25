#!/bin/bash
set -euo pipefail
# Never run on production, any other project or outside this approved staging.
[ "${RAILWAY_PROJECT_ID:-}" = "7e1dc607-2d36-4b63-a833-0f7dd88210be" ]
[ "${RAILWAY_ENVIRONMENT_ID:-}" = "5f4aefe1-9ca5-47bd-aba5-4b627d0738ee" ]
[ "${RAILWAY_ENVIRONMENT_NAME:-}" = "staging" ]
cd /app/backend
export PATH="/usr/local/bin:/usr/lib/postgresql/16/bin:/usr/bin:/bin"
export PGDATA="$(mktemp -d /tmp/uid-stage.XXXXXXXX)"
chown postgres:postgres "$PGDATA"
trap 'runuser -u postgres -- pg_ctl -D "$PGDATA" -m fast -w stop >/dev/null 2>&1 || true; rm -rf "$PGDATA"' EXIT
runuser -u postgres -- initdb -D "$PGDATA" -A trust -U synthetic >/dev/null
runuser -u postgres -- pg_ctl -D "$PGDATA" -o "-h 127.0.0.1 -p 55439 -c unix_socket_directories=''" -w start
export DATABASE_URL=postgresql://synthetic@127.0.0.1:55439/vanta_uid_test
createdb -h 127.0.0.1 -p 55439 -U synthetic vanta_uid_test
# Drop the UID model only to represent the existing pre-migration schema.
node -e 'const fs=require("fs");const s=fs.readFileSync("prisma/schema.prisma","utf8");const old=s.replace(/^\s*vantaUid\s+UserUid\?\s*$/m,"").replace(/^model UserUid \{[\s\S]*?^\}/m,"");if(old===s || /model UserUid/.test(old) || /vantaUid\s+UserUid/.test(old)) throw Error("UID schema removal failed");fs.writeFileSync("prisma/uid-stage-before.prisma",old)'
JWT_SECRET="$(openssl rand -hex 32)"
run() { env -i PATH="$PATH" HOME=/tmp NODE_ENV=test DATABASE_URL="$DATABASE_URL" VANTA_UID_TEST_DATABASE_URL="$DATABASE_URL" JWT_SECRET="$JWT_SECRET" JWT_REFRESH_SECRET="$JWT_SECRET" FRONTEND_URL=http://127.0.0.1:3000 VANTA_MONETIZATION_PAUSED=true VAI_ENABLED=false VAI_INFERENCE_ENABLED=false "$@"; }
run timeout 90s ./node_modules/.bin/prisma db push --schema prisma/uid-stage-before.prisma --skip-generate
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO "User" ("id","username","coins","dateOfBirth","updatedAt","status","role") VALUES
('qa-owner','syntheticowner',42,'1995-01-01',now(),'ACTIVE','USER'),
('qa-viewer','syntheticviewer',73,'1995-01-01',now(),'ACTIVE','USER'),
('qa-admin','syntheticadmin',0,'1995-01-01',now(),'ACTIVE','ADMIN'),
('qa-deleted','syntheticdeleted',0,'1995-01-01',now(),'DELETED','USER');
SQL
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/migrations/20261225003000_vanta_user_uid/migration.sql
run timeout 160s npm test -- --runInBand src/__tests__/vanta-uid.test.ts src/__tests__/admin-user-search.test.ts src/__tests__/vanta-uid.postgres.integration.test.ts
run timeout 120s node -r ts-node/register/transpile-only uid-staging-http.cjs
echo "VANTA_UID_STAGING_PASS exact PR504 parent 3dcc3d047ea280a409c78d4e4422866396f892bf"
