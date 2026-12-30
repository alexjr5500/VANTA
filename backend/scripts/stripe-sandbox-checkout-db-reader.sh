#!/usr/bin/env bash
set -euo pipefail
# Fixed host-local ephemeral GitHub service only. No arbitrary DB URLs.
test "${GITHUB_ACTIONS:-}" = true
test "${RUNNER_ENVIRONMENT:-}" = github-hosted
test "${GITHUB_REPOSITORY:-}" = alexjr5500/VANTA
test "${VANTA_CI_STRIPE_CHECKOUT_QA:-}" = yes
test "${NODE_ENV:-}" = test
test "${RUNNER_DEBUG:-0}" != 1
test -n "${QA_POSTGRES_CONTAINER:-}"
[[ "$QA_POSTGRES_CONTAINER" =~ ^[0-9a-f]{12,64}$ ]]
# All credentials here are fixed local CI fixture values, never provider secrets.
docker exec -i "$QA_POSTGRES_CONTAINER" psql -X -q -U test -d vanta_stripe_checkout_qa --set=ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE stripeqa_reader LOGIN PASSWORD 'stripeqa_reader' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION;
ALTER ROLE stripeqa_reader SET default_transaction_read_only = on;
REVOKE CONNECT, TEMPORARY ON DATABASE vanta_stripe_checkout_qa FROM PUBLIC;
GRANT CONNECT ON DATABASE vanta_stripe_checkout_qa TO stripeqa_reader;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO stripeqa_reader;
GRANT SELECT ON TABLE "User", "Wallet", "SparkCoinPackage", "PurchaseOrder", "ShopCardCheckout", "WalletTransaction", "WalletAuditLog" TO stripeqa_reader;
SQL
actual="$(docker exec -e PGPASSWORD=stripeqa_reader "$QA_POSTGRES_CONTAINER" psql -X -At -F '|' -h 127.0.0.1 -U stripeqa_reader -d vanta_stripe_checkout_qa --set=ON_ERROR_STOP=1 -c "SELECT current_setting('transaction_read_only'), has_table_privilege(current_user, '\"Wallet\"', 'SELECT'), has_table_privilege(current_user, '\"Wallet\"', 'INSERT'), has_table_privilege(current_user, '\"Wallet\"', 'UPDATE'), has_table_privilege(current_user, '\"Wallet\"', 'DELETE');")"
test "$actual" = 'on|t|f|f|f'
echo 'DISPOSABLE_POSTGRES_READER_VERIFIED: SELECT permitted; wallet mutation denied'
