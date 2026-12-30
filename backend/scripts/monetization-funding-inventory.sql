-- Phase 2 historical funding inventory. PostgreSQL / psql only.
-- Run on a disposable synthetic database first; then an authorized read-only
-- connection to a consistent snapshot/replica, with operator review.
-- psql -X --set=ON_ERROR_STOP=1 --file=backend/scripts/monetization-funding-inventory.sql
-- Never include connection strings, identifiers or raw rows in shared evidence.
-- This is an inventory, NOT an eligibility classifier, reconciliation repair,
-- provider settlement confirmation, or authorization to release a payout.
-- COMPLETED/live purchases are candidates only; provider cash, disputes, fees,
-- downstream spends and provenance must be verified independently.
-- No balance changes, migration, backfill, or production admission changes.

\set ON_ERROR_STOP on
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '3s';

SELECT transaction_timestamp() AT TIME ZONE 'UTC' AS snapshot_utc,
       current_setting('transaction_read_only') AS transaction_read_only,
       current_setting('transaction_isolation') AS snapshot_isolation;

-- Snapshot totals. Separate coin units from USD amounts; invalid monetary values
-- are counted instead of silently treated as zero.
SELECT count(*) AS wallet_count,
       sum("coinBalance"::bigint) AS total_coins,
       sum("lockedCoins"::bigint) AS locked_coins,
       count(*) FILTER (WHERE "coinBalance" < 0 OR "lockedCoins" < 0
                         OR "lockedCoins" > "coinBalance") AS invalid_coin_wallets,
       sum("earningsBalance"::numeric) FILTER
         (WHERE "earningsBalance"::text NOT IN ('NaN', 'Infinity', '-Infinity')) AS recorded_earnings_usd,
       count(*) FILTER (WHERE "earningsBalance"::text IN ('NaN', 'Infinity', '-Infinity')
                         OR "earningsBalance" < 0) AS invalid_earnings_wallets
FROM "Wallet";

-- Keep original provider/currency/mode/status dimensions separate. Order amount
-- is recorded gross, not net provider proceeds or available cash.
SELECT provider, currency, COALESCE("paymentMode", 'UNSPECIFIED') AS payment_mode,
       status, count(*) AS orders, sum(coins::bigint) AS recorded_coins,
       sum(amount::numeric) FILTER
         (WHERE amount::text NOT IN ('NaN', 'Infinity', '-Infinity')) AS recorded_order_amount,
       count(*) FILTER (WHERE coins <= 0 OR amount <= 0
                         OR amount::text IN ('NaN', 'Infinity', '-Infinity')) AS invalid_orders,
       count(*) FILTER (WHERE "confirmedAt" IS NULL) AS missing_confirmation_time
FROM "PurchaseOrder"
GROUP BY 1, 2, 3, 4
ORDER BY 1, 2, 3, 4;

-- Exact candidate order-to-ledger correspondence. Only completed/refunded
-- orders should already have an original purchase; refunded orders should
-- also have a compensating debit. Extra rows, wrong recipients, wrong
-- amounts, and unexpected statuses are anomalies, not auto-repair instructions.
WITH linked AS (
  SELECT o.status, COALESCE(o."paymentMode", 'UNSPECIFIED') AS payment_mode,
         count(*) FILTER (WHERE t.type = 'PURCHASE') AS purchase_rows,
         count(*) FILTER (WHERE t.type = 'PURCHASE' AND t.currency = 'VANTA'
           AND t.status = 'COMPLETED' AND t.amount = o.coins
           AND t."userId" = COALESCE(o."recipientUserId", o."userId")) AS exact_purchase_rows,
         count(*) FILTER (WHERE t.type = 'REFUND') AS refund_rows,
         count(*) FILTER (WHERE t.type = 'REFUND' AND t.currency = 'VANTA'
           AND t.status = 'COMPLETED' AND t.amount = -o.coins::bigint
           AND t."userId" = COALESCE(o."recipientUserId", o."userId")) AS exact_refund_rows
  FROM "PurchaseOrder" o
  LEFT JOIN "WalletTransaction" t ON t.reference = o.id
    AND t.type IN ('PURCHASE', 'REFUND')
  GROUP BY o.id
)
SELECT status, payment_mode, count(*) AS orders,
       count(*) FILTER (WHERE purchase_rows = 0) AS no_purchase_row,
       count(*) FILTER (WHERE purchase_rows > 1) AS multiple_purchase_rows,
       count(*) FILTER (WHERE purchase_rows <> exact_purchase_rows) AS nonmatching_purchase,
       count(*) FILTER (WHERE status IN ('COMPLETED', 'REFUNDED')
                          AND exact_purchase_rows <> 1) AS expected_purchase_missing_or_ambiguous,
       count(*) FILTER (WHERE status NOT IN ('COMPLETED', 'REFUNDED')
                          AND purchase_rows > 0) AS unexpected_purchase,
       count(*) FILTER (WHERE status = 'REFUNDED'
                          AND (refund_rows <> 1 OR exact_refund_rows <> 1)) AS refund_link_anomalies,
       count(*) FILTER (WHERE status <> 'REFUNDED' AND refund_rows > 0) AS unexpected_refund
FROM linked GROUP BY 1, 2 ORDER BY 1, 2;

SELECT count(*) AS purchase_ledger_rows_without_order
FROM "WalletTransaction" t
WHERE t.type = 'PURCHASE'
  AND NOT EXISTS (SELECT 1 FROM "PurchaseOrder" o WHERE o.id = t.reference);

-- Raw recorded flows by type/status/currency, without inferring direction or
-- treating historical, reversed, promotional or recycled credits as cash.
SELECT currency, type, status, count(*) AS rows,
       sum(amount::numeric) FILTER
         (WHERE amount::text NOT IN ('NaN', 'Infinity', '-Infinity')) AS raw_amount,
       count(*) FILTER (WHERE amount::text IN ('NaN', 'Infinity', '-Infinity')) AS invalid_amounts
FROM "WalletTransaction"
GROUP BY 1, 2, 3 ORDER BY 1, 2, 3;

-- Outstanding obligations and historical settlement inventory. Gross, fee and
-- net retain the recorded values; currency/method groups must not be combined
-- as provider settlement evidence.
SELECT method, currency, status, count(*) AS withdrawals,
       sum(amount::numeric) FILTER
         (WHERE amount::text NOT IN ('NaN', 'Infinity', '-Infinity')) AS gross_recorded,
       sum(fee::numeric) FILTER
         (WHERE fee::text NOT IN ('NaN', 'Infinity', '-Infinity')) AS fee_recorded,
       sum("netAmount"::numeric) FILTER
         (WHERE "netAmount"::text NOT IN ('NaN', 'Infinity', '-Infinity')) AS net_recorded,
       count(*) FILTER (WHERE amount::text IN ('NaN', 'Infinity', '-Infinity')
         OR fee::text IN ('NaN', 'Infinity', '-Infinity')
         OR "netAmount"::text IN ('NaN', 'Infinity', '-Infinity')
         OR amount <= 0 OR fee < 0 OR "netAmount" <= 0
         OR abs(amount - fee - "netAmount") > 0.000001) AS invalid_or_inconsistent_amounts
FROM "Withdrawal"
GROUP BY 1, 2, 3 ORDER BY 1, 2, 3;

-- Gift evidence inventory: a matched earning does NOT establish cash backing.
-- Keep orphaned/ambiguous evidence visible. Missing USD row can legitimately
-- occur for incomplete three-coin groups or historical rules; review, not repair.
WITH gift_links AS (
  SELECT g.id, g.status, g.amount,
         count(*) FILTER (WHERE t.type = 'GIFT_SENT' AND t.currency = 'VANTA'
             AND t."userId" = g."senderId" AND t.amount = g.amount
             AND t.status = 'COMPLETED') AS sent_rows,
         count(*) FILTER (WHERE t.type = 'GIFT_RECEIVED' AND t.currency = 'VANTA'
             AND t."userId" = g."receiverId" AND t.status = 'COMPLETED') AS received_rows,
         count(*) FILTER (WHERE t.type = 'CREATOR_EARNING' AND t.currency = 'USD'
             AND t."userId" = g."receiverId" AND t.status = 'COMPLETED') AS earning_rows
  FROM "GiftTransaction" g
  LEFT JOIN "WalletTransaction" t ON t.reference = g.id
    AND t.type IN ('GIFT_SENT', 'GIFT_RECEIVED', 'CREATOR_EARNING')
  GROUP BY g.id
)
SELECT status, count(*) AS gifts, sum(amount::bigint) AS gift_coin_volume,
       count(*) FILTER (WHERE sent_rows <> 1) AS ambiguous_or_missing_sender,
       count(*) FILTER (WHERE received_rows <> 1) AS ambiguous_or_missing_recipient,
       count(*) FILTER (WHERE earning_rows = 0) AS no_matching_usd_earning,
       count(*) FILTER (WHERE earning_rows > 1) AS multiple_usd_earnings
FROM gift_links GROUP BY 1 ORDER BY 1;

-- Historical withdrawal-to-ledger correspondence. Current request accounting
-- records gross as a positive USD withdrawal amount; completed rows require
-- exactly one completed movement and a recorded provider reference/time.
-- No claim of bank/chain settlement is established by these fields.
WITH withdrawal_links AS (
  SELECT w.id, w.status, w."transactionHash", w."processedAt",
         count(t.id) AS ledger_rows,
         count(t.id) FILTER (WHERE t."userId"=w."userId" AND t.currency='USD'
           AND t.amount=w.amount AND t.fee=w.fee
           AND t.status=CASE WHEN w.status IN ('PENDING','PROCESSING','APPROVED','PAYOUT_RESERVED') THEN 'PENDING'
             WHEN w.status IN ('COMPLETED','FAILED','CANCELLED') THEN w.status ELSE NULL END) AS exact_rows
  FROM "Withdrawal" w
  LEFT JOIN "WalletTransaction" t ON t.reference=w.id AND t.type='WITHDRAWAL'
  GROUP BY w.id
)
SELECT CASE WHEN status IN ('PENDING','PROCESSING','APPROVED','PAYOUT_RESERVED','COMPLETED','FAILED','CANCELLED')
       THEN status ELSE 'UNRECOGNIZED' END AS withdrawal_status,
       count(*) AS withdrawals,
       count(*) FILTER (WHERE ledger_rows=0) AS missing_ledger,
       count(*) FILTER (WHERE ledger_rows>1) AS duplicate_ledger,
       count(*) FILTER (WHERE exact_rows<>1) AS missing_or_mismatched_movement,
       count(*) FILTER (WHERE status='COMPLETED' AND ("transactionHash" IS NULL OR "processedAt" IS NULL)) AS incomplete_paid_reference,
       count(*) FILTER (WHERE status<>'COMPLETED' AND "transactionHash" IS NOT NULL) AS unexpected_paid_reference
FROM withdrawal_links GROUP BY 1 ORDER BY 1;

SELECT count(*) AS orphaned_withdrawal_ledger_rows FROM "WalletTransaction" t
WHERE t.type='WITHDRAWAL' AND NOT EXISTS (SELECT 1 FROM "Withdrawal" w WHERE w.id=t.reference);

SELECT count(*) AS duplicated_normalized_withdrawal_references FROM (
  SELECT lower(trim("transactionHash")) FROM "Withdrawal"
  WHERE "transactionHash" IS NOT NULL AND trim("transactionHash")<>''
  GROUP BY 1 HAVING count(*)>1
) duplicates;

-- Counts of local provider-side evidence for completed/refunded orders.
-- These are recorded claims, not authenticated provider reports or cash.
SELECT
 count(*) FILTER (WHERE o.provider='crypto' AND o."paymentMode"='live') AS live_crypto_orders,
 count(*) FILTER (WHERE o.provider='crypto' AND o."paymentMode"='live' AND i."verifiedAt" IS NOT NULL
   AND i."settledAt" IS NOT NULL AND i."transactionHash" IS NOT NULL AND t.status='VERIFIED'
   AND t."verifiedAt" IS NOT NULL AND t."transactionHash" IS NOT NULL) AS crypto_orders_with_local_invoice_and_treasury_evidence,
 count(*) FILTER (WHERE o.provider='stripe' AND o."paymentMode"='test') AS stripe_test_orders,
 count(*) FILTER (WHERE o.provider='stripe' AND o."paymentMode"='test' AND c."sessionId" IS NOT NULL
   AND c."paymentIntentId" IS NOT NULL AND c."paidAt" IS NOT NULL AND c."settledAt" IS NOT NULL) AS stripe_test_with_local_checkout_evidence
FROM "PurchaseOrder" o
LEFT JOIN "ShopCryptoInvoice" i ON i."orderId"=o.id AND i.product='coins' AND i."payerId"=o."userId"
LEFT JOIN "ShopTreasuryTransfer" t ON t."invoiceId"=i.id
LEFT JOIN "ShopCardCheckout" c ON c."orderId"=o.id AND c.product='coins' AND c."payerId"=o."userId"
WHERE o.status IN ('COMPLETED','REFUNDED');

-- Exclusive historical classification: these are review queues, NOT balance
-- changes or cash-backed eligibility. Every order belongs to exactly one bucket.
-- Never infer Play provenance from a provider label or store availability.
WITH classified AS (
  SELECT CASE
    WHEN coins <= 0 OR amount <= 0 OR amount::text IN ('NaN','Infinity','-Infinity') THEN 'INVALID_RECORDED_ORDER'
    WHEN "paymentMode" = 'test' THEN 'TEST_EXCLUDED'
    WHEN status IN ('REFUNDED','CANCELLED','FAILED') OR "refundedAt" IS NOT NULL THEN 'REFUND_OR_FAILED_REVIEW'
    WHEN status <> 'COMPLETED' THEN 'NONCOMPLETED_REVIEW'
    WHEN "paymentMode" IS DISTINCT FROM 'live' THEN 'UNKNOWN_MODE_REVIEW'
    WHEN "confirmedAt" IS NULL THEN 'MISSING_CONFIRMATION_REVIEW'
    WHEN provider IN ('google-play','google_play','googleplay','playstore') THEN 'PLAY_BINDING_AND_SETTLEMENT_REQUIRED'
    WHEN provider = 'stripe' THEN 'STRIPE_SETTLEMENT_REQUIRED'
    WHEN provider = 'crypto' THEN 'CRYPTO_SETTLEMENT_REQUIRED'
    ELSE 'OTHER_PROVIDER_REVIEW' END AS review_bucket,
    coins, currency, amount
  FROM "PurchaseOrder"
)
SELECT review_bucket, count(*) AS orders,
       COALESCE(sum(coins::bigint),0) AS recorded_coins,
       COALESCE(sum(CASE WHEN currency='USD' AND amount::text NOT IN ('NaN','Infinity','-Infinity')
                        THEN amount::numeric ELSE 0 END),0) AS recorded_usd_gross_not_settled,
       count(*) FILTER (WHERE currency IS DISTINCT FROM 'USD') AS non_usd_orders
FROM classified GROUP BY review_bucket ORDER BY review_bucket;

-- Aggregate liability checks. A fraction of a cent is ambiguous for the
-- approved exact-cent model. Keep unknown earnings and paid/reserved
-- withdrawals separate rather than netting them against gross coin purchases.
SELECT count(*) FILTER (WHERE CASE
          WHEN "earningsBalance"::text IN ('NaN','Infinity','-Infinity') THEN false
          ELSE "earningsBalance"::numeric <> round("earningsBalance"::numeric,2) END) AS fraction_cent_wallets,
       count(*) FILTER (WHERE "earningsBalance" > 0 AND "earningsBalance"::text NOT IN ('NaN','Infinity','-Infinity')) AS positive_earnings_wallets,
       COALESCE(sum(CASE WHEN "earningsBalance" > 0 AND "earningsBalance"::text NOT IN ('NaN','Infinity','-Infinity')
                         THEN "earningsBalance"::numeric ELSE 0 END),0) AS positive_recorded_earnings_usd_needing_provenance
FROM "Wallet";

SELECT count(*) FILTER (WHERE status IN ('PENDING','PROCESSING','APPROVED','PAYOUT_RESERVED')) AS open_withdrawals,
       count(*) FILTER (WHERE status='COMPLETED') AS recorded_paid_withdrawals,
       count(*) FILTER (WHERE currency <> 'USD') AS non_usd_withdrawals,
       count(*) FILTER (WHERE CASE WHEN amount::text IN ('NaN','Infinity','-Infinity')
            OR fee::text IN ('NaN','Infinity','-Infinity') OR "netAmount"::text IN ('NaN','Infinity','-Infinity') THEN false
            ELSE amount::numeric <> round(amount::numeric,2) OR fee::numeric <> round(fee::numeric,2)
              OR "netAmount"::numeric <> round("netAmount"::numeric,2) END) AS fraction_cent_withdrawals
FROM "Withdrawal";

-- Canonical USD wallet cross-check, aggregate-only. This is deliberately a
-- conservative subset rather than a replacement for reconcileWallet (which
-- writes reconciliation/audit log rows). Any non-USD gift credit might be a
-- legacy cash gift, so exclude its wallet until the metadata is reviewed.
-- Unrecognized/ambiguous USD evidence also excludes the wallet. Float-to-
-- numeric conversion is diagnostic; it is not an exact-cent ledger migration.
WITH usd_rows AS (
  SELECT t."userId", t."walletId", t.type, t.status,
         CASE WHEN t.amount::text IN ('NaN','Infinity','-Infinity')
              THEN NULL ELSE t.amount::numeric END AS amount_usd
  FROM "WalletTransaction" t WHERE t.currency='USD'
), checked AS (
  SELECT r.*, w.id AS expected_wallet_id,
         CASE WHEN r.amount_usd IS NULL THEN true
           WHEN abs(r.amount_usd)*100 > 9007199254740991
             OR r.amount_usd <> round(r.amount_usd,2) THEN true
           WHEN r.type IN ('CREATOR_EARNING','ADMIN_CREDIT') AND r.amount_usd < 0 THEN true
           ELSE false END AS invalid_amount,
         (r.type NOT IN ('CREATOR_EARNING','ADMIN_CREDIT','WITHDRAWAL','ADMIN_DEBIT')
           OR r.status NOT IN ('PENDING','COMPLETED','FAILED','CANCELLED','REVERSED')
           OR (r.status='PENDING' AND r.type <> 'WITHDRAWAL')
           OR r."walletId" IS DISTINCT FROM w.id OR w.id IS NULL
           OR r.status='REVERSED') AS ambiguous
  FROM usd_rows r LEFT JOIN "Wallet" w ON w."userId"=r."userId"
), usd_by_wallet AS (
  SELECT "userId", count(*) AS usd_rows,
         count(*) FILTER (WHERE invalid_amount OR ambiguous) AS review_rows,
         COALESCE(sum(CASE WHEN NOT invalid_amount AND NOT ambiguous
           AND status IN ('PENDING','COMPLETED') THEN
             CASE WHEN type IN ('CREATOR_EARNING','ADMIN_CREDIT') THEN amount_usd*100
                  ELSE -abs(amount_usd)*100 END
           ELSE 0 END),0) AS canonical_ledger_cents
  FROM checked GROUP BY "userId"
), wallet_comparison AS (
  SELECT w.id,
         CASE WHEN w."earningsBalance"::text IN ('NaN','Infinity','-Infinity')
              THEN NULL ELSE w."earningsBalance"::numeric END AS stored_usd,
         COALESCE(u.review_rows,0) AS review_rows,
         COALESCE(u.canonical_ledger_cents,0) AS ledger_cents,
         EXISTS (SELECT 1 FROM "WalletTransaction" t
           WHERE t."userId"=w."userId" AND t.type='GIFT_RECEIVED'
             AND t.currency IS DISTINCT FROM 'USD') AS possible_legacy_gift
  FROM "Wallet" w LEFT JOIN usd_by_wallet u ON u."userId"=w."userId"
), classified AS (
  SELECT *, CASE WHEN stored_usd IS NULL THEN false
           ELSE stored_usd >= 0 AND stored_usd=round(stored_usd,2)
             AND stored_usd*100<=9007199254740991 AND abs(ledger_cents)<=9007199254740991
             AND review_rows=0 AND NOT possible_legacy_gift END AS comparable
  FROM wallet_comparison
)
SELECT count(*) AS wallets_considered,
       count(*) FILTER (WHERE comparable) AS canonical_usd_comparable,
       count(*) FILTER (WHERE comparable AND stored_usd*100=ledger_cents) AS canonical_usd_matches,
       count(*) FILTER (WHERE comparable AND stored_usd*100<>ledger_cents) AS canonical_usd_discrepancies,
       count(*) FILTER (WHERE NOT comparable) AS usd_wallets_requiring_manual_review,
       count(*) FILTER (WHERE possible_legacy_gift) AS wallets_with_possible_legacy_cash_gift,
       count(*) FILTER (WHERE review_rows>0) AS wallets_with_ambiguous_usd_rows,
       COALESCE(sum(abs(stored_usd*100-ledger_cents))
         FILTER (WHERE comparable AND stored_usd*100<>ledger_cents),0) AS absolute_canonical_difference_cents
FROM classified;

-- Ledger records without a matching wallet owner/link must be reviewed even
-- when their owner is absent from the wallet comparison above.
SELECT count(*) FILTER (WHERE w.id IS NULL) AS usd_ledger_rows_without_wallet_owner,
       count(*) FILTER (WHERE w.id IS NOT NULL AND t."walletId" IS DISTINCT FROM w.id) AS usd_ledger_rows_with_wrong_or_missing_wallet_link
FROM "WalletTransaction" t LEFT JOIN "Wallet" w ON w."userId"=t."userId"
WHERE t.currency='USD';

-- Subscription accounting is a separate creator-earnings source. Subscription
-- ids are reused by upsert/renewal; do not demand exactly one ledger pair per
-- subscription id. Compare counts over its lifetime, never infer settlement or
-- eligibility from a matched pair, and do not expose subscription/user ids.
WITH subscription_links AS (
  SELECT s.id,
         count(t.id) FILTER (WHERE t.type='SUBSCRIPTION' AND t.currency='VANTA'
           AND t."userId"=s."subscriberId" AND t.status='COMPLETED') AS completed_spends,
         count(t.id) FILTER (WHERE t.type='CREATOR_EARNING' AND t.currency='USD'
           AND t."userId"=s."creatorId" AND t.status='COMPLETED') AS completed_earnings,
         count(t.id) FILTER (WHERE t.type='SUBSCRIPTION' AND t.status='COMPLETED'
           AND (t.currency<>'VANTA' OR t."userId"<>s."subscriberId")) AS wrong_spend_rows,
         count(t.id) FILTER (WHERE t.type='CREATOR_EARNING' AND t.status='COMPLETED'
           AND (t.currency<>'USD' OR t."userId"<>s."creatorId")) AS wrong_earning_rows
  FROM "CreatorSubscription" s LEFT JOIN "WalletTransaction" t
    ON t.reference=s.id AND t.type IN ('SUBSCRIPTION','CREATOR_EARNING')
  GROUP BY s.id
)
SELECT count(*) AS subscription_records,
       COALESCE(sum(completed_spends),0) AS linked_completed_subscription_spends,
       COALESCE(sum(completed_earnings),0) AS linked_completed_subscription_earnings,
       count(*) FILTER (WHERE completed_spends<>completed_earnings
         OR wrong_spend_rows>0 OR wrong_earning_rows>0) AS subscription_link_review,
       count(*) FILTER (WHERE completed_spends=0 AND completed_earnings=0) AS subscriptions_without_completed_ledger_pair
FROM subscription_links;

SELECT count(*) AS subscription_spends_without_current_subscription_record
FROM "WalletTransaction" t
WHERE t.type='SUBSCRIPTION' AND t.status='COMPLETED'
  AND NOT EXISTS (SELECT 1 FROM "CreatorSubscription" s WHERE s.id=t.reference);

-- End explicitly without committing even a read-only transaction.
ROLLBACK;

