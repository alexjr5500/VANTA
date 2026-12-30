# VANTA Phase 2 — operator acceptance runbook

Do not merge PR #419 or enable new production payment or payout functions until the evidence below is reviewed. Current branch: `prepare-monetization-release-safety`. Existing coin/gift/transfer rates and balances stay intact. No real card, withdrawal, bank transfer, balance backfill, or production migration is needed for these checks.

## 1. Stripe sandbox checkout and independent read verification

1. Open [Stripe sandboxes](https://dashboard.stripe.com/sandboxes), select/create a dedicated VANTA test sandbox, and verify that you are **not in live mode**.
2. From [API keys](https://dashboard.stripe.com/test/apikeys), create a restricted test key named VANTA reconciliation. Read-only permissions for account details, Checkout Sessions, Payment Intents, Charges, Balance Transactions (Balance), Refunds and Disputes. Stripe dashboard permission group names can vary; map the GET operations in the candidate to their read permissions. Do not give write access or access to live mode. Save only in the isolated sandbox secrets manager. For GitHub-hosted credential QA, follow the protected environment procedure below. Never send the key in chat, repository content, screenshots, logs, workflow inputs or command arguments.
   - **No additional Railway resources approved:** the [protected GitHub Actions credential QA](STRIPE_SANDBOX_GITHUB_QA.md) provides a least-privilege real Stripe GET preflight without persistent hosting. This preflight passed with all eight actual GET probes after adding the individual Accounts Read permission. It is not a completed checkout or settlement verification. The [protected disposable PostgreSQL checkout workflow](STRIPE_SANDBOX_CHECKOUT_GITHUB_QA.md) now provides the alternative service-level checkout and independent evidence gate without persistent hosting. Use it only after the synthetic rehearsal passes; full frontend/webhook and migration verification remain separate. Never use a public log for Checkout URLs.
3. Separately prepare the existing VANTA test checkout in an isolated non-production app/database with the gift and card migrations and canonical coin catalog. Follow [existing checkout prerequisites](../backend/docs/shop-card-release-gate.md). In that sandbox only, set `VANTA_SHOP_SANDBOX_ENABLED=true`, `VANTA_COIN_PAYMENT_MODE=test`, `VANTA_SHOP_CARD_TEST_ENABLED=true`, the sandbox checkout's separate Stripe test secret and webhook signing secret, and the proper staging APP_PUBLIC_URL. Do not copy production user or wallet data into the sandbox. Do not change the production finance admission flags or reuse production credentials.
4. Use a synthetic user in the isolated VANTA web shop to complete a test coin checkout using a [Stripe test card](https://docs.stripe.com/testing?testing-method=card-numbers). For a successful Visa scenario, Stripe documents 4242 4242 4242 4242 with a future expiry and any test CVC. No real card or money. Preserve the completed sandbox order ID in the secure operator environment.
5. Build the backend on the draft branch, using the normal repository dependency install/build. Run the operator-only acceptance command from the repository root, after placing the following values in the **isolated** process secret environment:

| Variable | Value |
| --- | --- |
| VANTA_FINANCE_SANDBOX_DATABASE_URL | Read access to the isolated sandbox PostgreSQL database; explicitly separate from any default/production DATABASE_URL |
| VANTA_STRIPE_RECONCILIATION_TEST_KEY | Restricted sandbox key beginning with rk_test_ |
| VANTA_STRIPE_RECONCILIATION_ACCOUNT | Matching sandbox Stripe account ID beginning with acct_ |
| VANTA_STRIPE_RECONCILIATION_TEST_ORDER_ID | Completed VANTA sandbox coin purchase order ID |

```bash
npm --prefix backend run build
npm --prefix backend run finance:stripe-sandbox-check
```

The command refuses production NODE_ENV, a default database URL, or missing credentials, and reads the stored sandbox order in a READ ONLY transaction before making authenticated fixed-host GET requests. It returns a versioned sanitized summary only: USD purchase gross, separate processor balance currency/gross/fee/net in that currency's minor units, provider FX rate, USD refund/dispute amounts, observed state and zero eligible cash. USD and the observed USD-to-AUD sandbox cohort are supported; other settlement currencies or inconsistent conversion values stop for review. No production FX accounting or cash release is implied. Share that summary only. If it fails, check sandbox status, credentials, account mapping and read permissions without printing the secret. The local operator must ensure the selected database actually is isolated; the command cannot prove infrastructure ownership from a URI. A successfully captured sandbox payment can still have pending Stripe balance. Neither case establishes real settled cash.

## 2. Historical read-only financial inventory

Operator authorization is for aggregate output only. In the connected Railway production project the database is private; no suitable SQL execution capability is currently available to the agent. Do not create a public TCP proxy, export raw data or use production admin credentials to bypass this. Use an approved existing read-only snapshot or replica/connection, with a read-only database role and access inside the private network. If one is not available, ask the infrastructure owner to provision a secure approved read path first.

From a checked-out copy of the draft branch and a terminal with PostgreSQL psql already authenticated to that read-only target (using a local service/credential configuration rather than pasting a connection string into chat):

```bash
psql -X --set=ON_ERROR_STOP=1 --file=backend/scripts/monetization-funding-inventory.sql > vanta-funding-inventory-aggregate.txt
```

For example, set PGSERVICE to your configured read-only service before that command. Verify that snapshot_utc, transaction_read_only=on and snapshot_isolation=repeatable read are present and that execution finishes with ROLLBACK and no errors. Share only the aggregate output, not database URLs, access credentials, database backups, individual transactions, IDs or rows. The report inventories wallet balances, purchase/refund evidence, gift links, withdrawal gross/net/fee and ledger linkage, duplicate normalized payout references, and local provider evidence counts. It also assigns each order to exactly one review queue and separately counts fractional-cent and positive recorded liabilities. It does not prove provider settlement or authorize reclassification. Any missing/incompatible schema or timeout stops the snapshot; report the error, do not modify the production database.

## 3. Google Play

Repository audit found package `com.vanta.app` and no native BillingClient dependency or Android Publisher purchase verification integration. Console payment availability alone does not establish an implemented VANTA purchase or durable server-binding. Before trusting any report, implement and verify a server-owned native purchase/catalog/order binding; never accept caller-supplied SKU, account/quantity, token or price as authority. Use the Developer API productsv2 GET for state and a distinct least-privilege read-only Google Cloud Storage credential scoped to Play earnings reports. Pin the developer report bucket; obtain the monthly earnings archives and later amendments/adjustments from Play Console. The candidate verifies a single bounded ZIP/CSV, exact object generation and digest, package/SKU/order/token and state, USD gross, Google fee, tax, refunds and reported chargebacks/adjustments. This first cohort supports single-unit USD buyer/merchant transactions; FX, multi-unit, amended reports, aggregate chargeback fees and unsupported formats require manual review. API and archive fixtures are synthetic; no provider account was accessed. Earnings reports precede actual payout; independently reconcile the bank/treasury statement and subsequent adjustments before considering any funding eligibility. There is no live purchase verification, coin credit or paid liability linkage in this increment.

The new disposable journal requires a pre-existing server-owned native binding including the order, payer, SKU, token and Google order digests, canonical coin quantity and gross cents; it compares the actual order and uniquely linked wallet purchase/refund movements. It pins monthly archive generations and CSV digests, rejects substitutions, repeats purchase verification after report collection, and records idempotent append-only observations. Changed archives require manual amendment review. All fixtures and the journal are isolated; a genuine native billing adapter, approved SKU catalogue, authenticated report access, verified payout/treasury statement and cross-period adjustment review are still needed. This is not live Play reconciliation.

Confirm Google Play's [Payments policy](https://support.google.com/googleplay/android-developer/answer/9858738) and obtain documented merchant/platform approval for the intended coin-gift and creator cash-out arrangement before enabling real Play-derived funding. Keep user in-app currency distinct from verified creator earnings; do not introduce a coin cash-out or bypass the store's billing rules.

## 4. Release decision

- Prior CI: 13/13 jobs plus secret scan and 8/8 Stripe mock/disposable DB cases passed. New Google Play and expanded historical inventory CI must pass.
- Actual Stripe sandbox acceptance [run 52533990421, attempt 2](https://github.com/alexjr5500/VANTA/actions/runs/52533990421/attempts/2) passed wallet crediting, replay and independent evidence: USD 100 cents; AUD gross 154, fee 39, net 115 minor units; provider balance pending; zero cash-eligible cents. Bank settlement and webhook delivery were not tested. Do not repeat the checkout solely for this passed milestone.
- Real Google Play native binding, purchase/earnings and bank settlement evidence: pending.
- Historical aggregate snapshot and reviewed liability reconciliation: pending.
- Runtime eligibility rollout, dispute-to-paid-liability recovery, compliance and approved release: pending.
- Paystack live integration phase: blocked until the above acceptance gates are met.

