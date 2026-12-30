/**
 * Additive funding schema candidate. This module only constructs DDL; it
 * never connects to a database, runs a migration or registers an adapter.
 * The isolated CI tests install this exact candidate into a generated schema.
 * A production migration, role grants, monitored rollout and historical
 * reconciliation still require independent review and acceptance.
 */
export function fundingSchemaName(schema: string) {
  if (schema !== 'vanta_funding' && !/^funding_ci_[a-f0-9]{32}$/.test(schema)) throw new Error('Invalid funding schema');
  return '"' + schema + '"';
}
export function fundingLedgerSchemaStatements(schema: string): string[] {
  const q = (name: string) => fundingSchemaName(schema) + '."' + name + '"';
  return [
    'CREATE TABLE ' + q('scope_lock') + " (kind text NOT NULL CHECK(kind IN ('EVENT','OWNER')), id text NOT NULL, PRIMARY KEY(kind,id))",
        'CREATE TABLE ' + q('root') + " (id text PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('SETTLED_PURCHASE','PROMOTIONAL','RECYCLED_GIFT','LEGACY_UNKNOWN')), disputed boolean NOT NULL DEFAULT false, settlement_ref text UNIQUE, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), disputed_at timestamptz, issued_coins bigint NOT NULL CHECK (issued_coins > 0), initial_backing bigint NOT NULL CHECK (initial_backing >= 0), CHECK ((kind = 'SETTLED_PURCHASE' AND settlement_ref IS NOT NULL AND initial_backing > 0) OR (kind <> 'SETTLED_PURCHASE' AND settlement_ref IS NULL AND initial_backing = 0)))",
        'CREATE TABLE ' + q('lot') + ' (id text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), root_id text NOT NULL REFERENCES ' + q('root') + '(id), owner_id text NOT NULL, coins bigint NOT NULL CHECK (coins >= 0), backing_cents bigint NOT NULL CHECK (backing_cents >= 0), CHECK (coins > 0 OR backing_cents = 0), UNIQUE(id,root_id))',
        'CREATE TABLE ' + q('event') + ' (id text PRIMARY KEY, fingerprint text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), finalized_at timestamptz, result text)',
        'CREATE TABLE ' + q('movement') + ' (event_id text NOT NULL REFERENCES ' + q('event') + '(id), source_lot text NOT NULL REFERENCES ' + q('lot') + '(id), root_id text NOT NULL REFERENCES ' + q('root') + '(id), recipient_lot text REFERENCES ' + q('lot') + '(id), spent_coins bigint NOT NULL CHECK (spent_coins > 0), consumed_backing bigint NOT NULL CHECK (consumed_backing >= 0), retired_backing bigint NOT NULL CHECK (retired_backing >= 0 AND retired_backing <= consumed_backing), PRIMARY KEY(event_id,source_lot), FOREIGN KEY(source_lot,root_id) REFERENCES ' + q('lot') + '(id,root_id))',
        'CREATE TABLE ' + q('root_parent') + ' (child text NOT NULL REFERENCES ' + q('root') + '(id), parent text NOT NULL REFERENCES ' + q('root') + '(id), CHECK (child <> parent), PRIMARY KEY(child,parent))',
        'CREATE TABLE ' + q('earning') + ' (event_id text PRIMARY KEY REFERENCES ' + q('event') + '(id), owner_id text NOT NULL, cents bigint NOT NULL CHECK (cents > 0))',
        'CREATE TABLE ' + q('earning_root') + ' (event_id text NOT NULL REFERENCES ' + q('earning') + '(event_id), root_id text NOT NULL REFERENCES ' + q('root') + '(id), PRIMARY KEY(event_id,root_id))',
        'CREATE TABLE ' + q('withdrawal_reservation') + " (id text PRIMARY KEY, owner_id text NOT NULL, gross_cents bigint NOT NULL CHECK (gross_cents>0), created_at timestamptz NOT NULL DEFAULT clock_timestamp(), transitioned_at timestamptz, status text NOT NULL CHECK(status IN ('RESERVED','PAYOUT_RESERVED','RELEASED','PAID')))",
        'CREATE TABLE ' + q('withdrawal_allocation') + ' (withdrawal_id text NOT NULL REFERENCES ' + q('withdrawal_reservation') + '(id), earning_id text NOT NULL REFERENCES ' + q('earning') + '(event_id), cents bigint NOT NULL CHECK(cents>0), PRIMARY KEY(withdrawal_id,earning_id))',
    'CREATE TABLE ' + q('withdrawal_payout') + " (withdrawal_id text PRIMARY KEY REFERENCES " + q('withdrawal_reservation') + "(id), gross_cents bigint NOT NULL CHECK(gross_cents>0), fee_cents bigint NOT NULL CHECK(fee_cents>=0), net_cents bigint NOT NULL CHECK(net_cents>0), network text NOT NULL CHECK(network='usdt-bep20'), tx_hash text NOT NULL CHECK(tx_hash ~ '^0x[0-9a-f]{64}$'), source text NOT NULL CHECK(source ~ '^0x[0-9a-f]{40}$'), destination text NOT NULL CHECK(destination ~ '^0x[0-9a-f]{40}$'), confirmations integer NOT NULL CHECK(confirmations>=12), block_number bigint NOT NULL CHECK(block_number>0), block_hash text NOT NULL CHECK(block_hash ~ '^0x[0-9a-f]{64}$'), verified_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), CHECK(gross_cents=fee_cents+net_cents), CHECK(source<>destination), UNIQUE(network,tx_hash))",
    // Intake evidence is NOT spendable backing; never relabel historic balances.
    'CREATE TABLE ' + q('purchase_settlement') + " (order_id text PRIMARY KEY, invoice_id text UNIQUE NOT NULL, treasury_id text UNIQUE NOT NULL, payer_id text NOT NULL, recipient_id text NOT NULL, network text NOT NULL, payment_hash text NOT NULL, treasury_hash text NOT NULL, treasury_destination text NOT NULL, amount_atomic text NOT NULL CHECK(amount_atomic ~ '^[1-9][0-9]{0,77}$'), report_ref text NOT NULL UNIQUE, report_digest text NOT NULL CHECK(report_digest ~ '^[0-9a-f]{64}$'), signer_key_id text NOT NULL, signed_payload_digest text NOT NULL UNIQUE CHECK(signed_payload_digest ~ '^[0-9a-f]{64}$'), coins bigint NOT NULL CHECK(coins>0), gross_cents bigint NOT NULL CHECK(gross_cents>0), deductions_cents bigint NOT NULL CHECK(deductions_cents>=0), net_cents bigint NOT NULL CHECK(net_cents>0), fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'), report_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), status text NOT NULL DEFAULT 'RECONCILIATION_REQUIRED' CHECK(status='RECONCILIATION_REQUIRED'), CHECK (gross_cents=deductions_cents+net_cents), CHECK (payment_hash<>treasury_hash), UNIQUE(network,payment_hash), UNIQUE(network,treasury_hash))",
    'CREATE TABLE ' + q('purchase_settlement_claim') + " (network text NOT NULL, tx_hash text NOT NULL, order_id text REFERENCES " + q('purchase_settlement') + "(order_id), withdrawal_id text UNIQUE REFERENCES " + q('withdrawal_payout') + "(withdrawal_id), role text NOT NULL CHECK(role IN ('INCOMING','TREASURY','REFUND','WITHDRAWAL')), PRIMARY KEY(network,tx_hash), CHECK((role='WITHDRAWAL' AND withdrawal_id IS NOT NULL AND order_id IS NULL) OR (role<>'WITHDRAWAL' AND withdrawal_id IS NULL AND order_id IS NOT NULL)))",
    'CREATE UNIQUE INDEX ON ' + q('purchase_settlement_claim') + " (order_id,role) WHERE role IN ('INCOMING','TREASURY')",
    'CREATE TABLE ' + q('settlement_adjustment') + " (report_ref text PRIMARY KEY, order_id text NOT NULL REFERENCES " + q('purchase_settlement') + "(order_id), external_ref text NOT NULL UNIQUE, kind text NOT NULL CHECK(kind IN ('REFUND_CONFIRMED','DISPUTE_OPEN')), refund_hash text, amount_cents bigint NOT NULL CHECK(amount_cents>0), report_digest text NOT NULL CHECK(report_digest ~ '^[0-9a-f]{64}$'), signer_key_id text NOT NULL, signed_payload_digest text NOT NULL UNIQUE CHECK(signed_payload_digest ~ '^[0-9a-f]{64}$'), report_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), CHECK((kind='REFUND_CONFIRMED' AND refund_hash ~ '^0x[0-9a-f]{64}$') OR (kind='DISPUTE_OPEN' AND refund_hash IS NULL)))",
    // Sandboxed card evidence cannot become cash-backed funding or a payout.
    'CREATE TABLE ' + q('stripe_sandbox_binding') + " (order_id text PRIMARY KEY, account_id text NOT NULL, checkout_id text NOT NULL UNIQUE, session_id text NOT NULL UNIQUE, intent_id text NOT NULL UNIQUE, charge_id text NOT NULL UNIQUE, balance_tx_id text NOT NULL UNIQUE)",
    'CREATE TABLE ' + q('stripe_sandbox_observation') + " (fingerprint text PRIMARY KEY CHECK(fingerprint ~ '^[0-9a-f]{64}$'), order_id text NOT NULL REFERENCES " + q('stripe_sandbox_binding') + "(order_id), observed_at timestamptz NOT NULL, status text NOT NULL CHECK(status IN ('REVIEW_REQUIRED','SANDBOX_BALANCE_AVAILABLE','SANDBOX_BALANCE_PENDING')), cash_eligible_cents bigint NOT NULL CHECK(cash_eligible_cents=0), evidence jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp())",
    'CREATE INDEX ON ' + q('stripe_sandbox_observation') + ' (order_id,observed_at)',
    // Native purchase and report evidence only; no funding root or payout is created.
    'CREATE TABLE ' + q('play_coin_binding') + " (order_id text PRIMARY KEY, payer_id text NOT NULL, product_id text NOT NULL, account_binding text NOT NULL, google_order_digest text NOT NULL UNIQUE CHECK(google_order_digest ~ '^[0-9a-f]{64}$'), token_digest text NOT NULL UNIQUE CHECK(token_digest ~ '^[0-9a-f]{64}$'), coins bigint NOT NULL CHECK(coins>0), gross_cents bigint NOT NULL CHECK(gross_cents>0))",
    'CREATE TABLE ' + q('play_report_generation') + " (period text PRIMARY KEY CHECK(period ~ '^20[0-9]{2}(0[1-9]|1[0-2])$'), generation text NOT NULL CHECK(generation ~ '^[1-9][0-9]{0,30}$'), archive_digest text NOT NULL CHECK(archive_digest ~ '^[0-9a-f]{64}$'), csv_digest text NOT NULL CHECK(csv_digest ~ '^[0-9a-f]{64}$'))",
    'CREATE TABLE ' + q('play_observation') + " (fingerprint text PRIMARY KEY CHECK(fingerprint ~ '^[0-9a-f]{64}$'), order_id text NOT NULL REFERENCES " + q('play_coin_binding') + "(order_id), status text NOT NULL CHECK(status IN ('REVIEW_REQUIRED','REPORT_MATCHED_UNSETTLED')), cash_eligible_cents bigint NOT NULL CHECK(cash_eligible_cents=0), evidence jsonb NOT NULL, observed_at timestamptz NOT NULL DEFAULT clock_timestamp())",
    'CREATE INDEX ON ' + q('play_observation') + ' (order_id,observed_at)',
    'CREATE INDEX ON ' + q('settlement_adjustment') + ' (order_id,kind)',
    'CREATE INDEX ON ' + q('purchase_settlement') + ' (recipient_id,created_at)',
    'CREATE INDEX ON ' + q('lot') + ' (owner_id, id) WHERE coins>0',
    'CREATE INDEX ON ' + q('root_parent') + ' (parent,child)',
    'CREATE INDEX ON ' + q('earning') + ' (owner_id,event_id)',
    'CREATE INDEX ON ' + q('earning_root') + ' (root_id,event_id)',
    'CREATE INDEX ON ' + q('withdrawal_reservation') + ' (owner_id,status)',
    'CREATE INDEX ON ' + q('withdrawal_allocation') + ' (earning_id,withdrawal_id)',

    // Financial evidence is append-only even if a caller mistakenly issues
    // UPDATE/DELETE. Mutable projections permit only explicit transitions.
    `CREATE FUNCTION ${q('guard_change')}() RETURNS trigger LANGUAGE plpgsql AS $funding$
      BEGIN
        IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Funding evidence cannot be deleted'; END IF;
        CASE TG_TABLE_NAME
          WHEN 'event' THEN
            IF NEW.id IS DISTINCT FROM OLD.id OR NEW.fingerprint IS DISTINCT FROM OLD.fingerprint
              OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.finalized_at IS DISTINCT FROM OLD.finalized_at
              OR OLD.result IS NOT NULL OR NEW.result IS NULL THEN RAISE EXCEPTION 'Funding event is immutable'; END IF;
            NEW.finalized_at=clock_timestamp();
          WHEN 'root' THEN
            IF NEW.id IS DISTINCT FROM OLD.id OR NEW.kind IS DISTINCT FROM OLD.kind
              OR NEW.settlement_ref IS DISTINCT FROM OLD.settlement_ref OR NEW.issued_coins IS DISTINCT FROM OLD.issued_coins
              OR NEW.initial_backing IS DISTINCT FROM OLD.initial_backing OR NEW.created_at IS DISTINCT FROM OLD.created_at
              OR NEW.disputed_at IS DISTINCT FROM OLD.disputed_at OR (OLD.disputed AND NOT NEW.disputed)
              THEN RAISE EXCEPTION 'Funding root identity or dispute hold is immutable'; END IF;
            IF NEW.disputed AND NOT OLD.disputed THEN NEW.disputed_at=clock_timestamp(); END IF;
          WHEN 'lot' THEN
            IF NEW.id IS DISTINCT FROM OLD.id OR NEW.root_id IS DISTINCT FROM OLD.root_id OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
              OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.coins > OLD.coins OR NEW.backing_cents > OLD.backing_cents
              THEN RAISE EXCEPTION 'Funding lot cannot be reassigned or increased'; END IF;
          WHEN 'withdrawal_reservation' THEN
            IF NEW.id IS DISTINCT FROM OLD.id OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
              OR NEW.gross_cents IS DISTINCT FROM OLD.gross_cents OR NEW.created_at IS DISTINCT FROM OLD.created_at
              OR NEW.transitioned_at IS DISTINCT FROM OLD.transitioned_at
              OR NOT ((OLD.status='RESERVED' AND NEW.status IN ('PAYOUT_RESERVED','RELEASED'))
                OR (OLD.status='PAYOUT_RESERVED' AND NEW.status='PAID' AND EXISTS (
                  SELECT 1 FROM ${q('withdrawal_payout')} p WHERE p.withdrawal_id=OLD.id AND p.gross_cents=OLD.gross_cents)))
              THEN RAISE EXCEPTION 'Invalid funding reservation transition'; END IF;
            NEW.transitioned_at=clock_timestamp();
          ELSE RAISE EXCEPTION 'Funding evidence is immutable';
        END CASE;
        RETURN NEW;
      END; $funding$`,
    ...['scope_lock','event','root','lot','movement','root_parent','earning','earning_root','withdrawal_reservation','withdrawal_allocation','purchase_settlement','purchase_settlement_claim','settlement_adjustment','withdrawal_payout','stripe_sandbox_binding','stripe_sandbox_observation','play_coin_binding','play_report_generation','play_observation']
      .map(name => 'CREATE TRIGGER funding_guard_change BEFORE UPDATE OR DELETE ON ' + q(name) +
        ' FOR EACH ROW EXECUTE FUNCTION ' + q('guard_change') + '()'),

    `CREATE FUNCTION ${q('claim_settlement_references')}() RETURNS trigger LANGUAGE plpgsql AS $funding$
      BEGIN
        INSERT INTO ${q('purchase_settlement_claim')}(network,tx_hash,order_id,role)
          VALUES (NEW.network,NEW.payment_hash,NEW.order_id,'INCOMING'),(NEW.network,NEW.treasury_hash,NEW.order_id,'TREASURY');
        RETURN NEW;
      END; $funding$`,
    'CREATE TRIGGER funding_claim_settlement AFTER INSERT ON ' + q('purchase_settlement') +
      ' FOR EACH ROW EXECUTE FUNCTION ' + q('claim_settlement_references') + '()',

    // Serialize adjustments per staged purchase even for direct SQL. A
    // confirmed refund can never reuse an incoming/outgoing chain reference.
    `CREATE FUNCTION ${q('guard_settlement_adjustment')}() RETURNS trigger LANGUAGE plpgsql AS $funding$
      DECLARE gross bigint; payment_network text; prior_refunds numeric;
      BEGIN
        SELECT gross_cents,network INTO gross,payment_network FROM ${q('purchase_settlement')} WHERE order_id=NEW.order_id FOR UPDATE;
        IF NOT FOUND OR NEW.amount_cents>gross THEN RAISE EXCEPTION 'Adjustment exceeds purchase gross'; END IF;
        IF NEW.kind='REFUND_CONFIRMED' THEN
          IF NEW.refund_hash IS NULL THEN RAISE EXCEPTION 'Refund reference required'; END IF;
          SELECT COALESCE(sum(amount_cents),0) INTO prior_refunds FROM ${q('settlement_adjustment')}
            WHERE order_id=NEW.order_id AND kind='REFUND_CONFIRMED';
          IF prior_refunds+NEW.amount_cents>gross THEN RAISE EXCEPTION 'Cumulative refunds exceed purchase gross'; END IF;
          INSERT INTO ${q('purchase_settlement_claim')}(network,tx_hash,order_id,role)
            VALUES (payment_network,NEW.refund_hash,NEW.order_id,'REFUND');
        END IF;
        RETURN NEW;
      END; $funding$`,
    'CREATE TRIGGER funding_guard_adjustment BEFORE INSERT ON ' + q('settlement_adjustment') +
      ' FOR EACH ROW EXECUTE FUNCTION ' + q('guard_settlement_adjustment') + '()',

    // A payout is evidence of already-completed external settlement, not an
    // instruction to send money. The receipt must match a fenced reservation.
    `CREATE FUNCTION ${q('guard_payout_receipt')}() RETURNS trigger LANGUAGE plpgsql AS $funding$
      DECLARE reservation_gross bigint; reservation_state text;
      BEGIN
        SELECT gross_cents,status INTO reservation_gross,reservation_state
          FROM ${q('withdrawal_reservation')} WHERE id=NEW.withdrawal_id FOR UPDATE;
        IF NOT FOUND OR reservation_state<>'PAYOUT_RESERVED' OR reservation_gross<>NEW.gross_cents THEN
          RAISE EXCEPTION 'Payout receipt does not match fenced gross reservation'; END IF;
        RETURN NEW;
      END; $funding$`,
    'CREATE TRIGGER funding_guard_payout BEFORE INSERT ON ' + q('withdrawal_payout') +
      ' FOR EACH ROW EXECUTE FUNCTION ' + q('guard_payout_receipt') + '()',
    `CREATE FUNCTION ${q('claim_payout_reference')}() RETURNS trigger LANGUAGE plpgsql AS $funding$
      BEGIN
        INSERT INTO ${q('purchase_settlement_claim')}(network,tx_hash,withdrawal_id,role)
          VALUES (NEW.network,NEW.tx_hash,NEW.withdrawal_id,'WITHDRAWAL');
        RETURN NEW;
      END; $funding$`,
    'CREATE TRIGGER funding_claim_payout AFTER INSERT ON ' + q('withdrawal_payout') +
      ' FOR EACH ROW EXECUTE FUNCTION ' + q('claim_payout_reference') + '()',

    // A root's ancestry can be constructed only before its first lot exists.
    // The application creates the child and all ancestry in one transaction
    // while holding its ancestors. Locking the child also serializes competing
    // attempts to append ancestry; links and exhausted lots cannot be deleted.
    `CREATE FUNCTION ${q('guard_parent')}() RETURNS trigger LANGUAGE plpgsql AS $funding$
      BEGIN
        PERFORM id FROM ${q('root')} WHERE id=NEW.child AND kind='RECYCLED_GIFT' FOR UPDATE;
        IF NOT FOUND OR EXISTS (SELECT 1 FROM ${q('lot')} WHERE root_id=NEW.child)
          OR EXISTS (WITH RECURSIVE ancestors(id) AS (SELECT NEW.parent UNION
            SELECT p.parent FROM ${q('root_parent')} p JOIN ancestors a ON p.child=a.id)
            SELECT 1 FROM ancestors WHERE id=NEW.child)
          THEN RAISE EXCEPTION 'Invalid or sealed funding ancestry'; END IF;
        RETURN NEW;
      END; $funding$`,
    'CREATE TRIGGER funding_guard_parent BEFORE INSERT ON ' + q('root_parent') +
      ' FOR EACH ROW EXECUTE FUNCTION ' + q('guard_parent') + '()',
    `CREATE FUNCTION ${q('guard_lot')}() RETURNS trigger LANGUAGE plpgsql AS $funding$
      DECLARE source_kind text;
      BEGIN
        SELECT kind INTO source_kind FROM ${q('root')} WHERE id=NEW.root_id FOR UPDATE;
        IF source_kind <> 'SETTLED_PURCHASE' AND NEW.backing_cents <> 0 THEN
          RAISE EXCEPTION 'Nonpurchase funding cannot carry cash backing';
        END IF;
        RETURN NEW;
      END; $funding$`,
    'CREATE TRIGGER funding_guard_lot BEFORE INSERT ON ' + q('lot') +
      ' FOR EACH ROW EXECUTE FUNCTION ' + q('guard_lot') + '()',
    `CREATE FUNCTION ${q('guard_allocation')}() RETURNS trigger LANGUAGE plpgsql AS $funding$
      DECLARE reservation_owner text; reservation_amount bigint; reservation_state text;
        earning_owner text; earning_amount bigint; reserved_amount numeric; earning_reserved numeric;
      BEGIN
        SELECT owner_id,gross_cents,status INTO reservation_owner,reservation_amount,reservation_state
          FROM ${q('withdrawal_reservation')} WHERE id=NEW.withdrawal_id FOR UPDATE;
        SELECT owner_id,cents INTO earning_owner,earning_amount FROM ${q('earning')} WHERE event_id=NEW.earning_id FOR UPDATE;
        IF reservation_owner IS DISTINCT FROM earning_owner OR reservation_state <> 'RESERVED' THEN
          RAISE EXCEPTION 'Funding allocation owner or reservation mismatch';
        END IF;
        SELECT COALESCE(sum(cents),0) INTO reserved_amount FROM ${q('withdrawal_allocation')} WHERE withdrawal_id=NEW.withdrawal_id;
        SELECT COALESCE(sum(a.cents),0) INTO earning_reserved FROM ${q('withdrawal_allocation')} a
          JOIN ${q('withdrawal_reservation')} w ON w.id=a.withdrawal_id WHERE a.earning_id=NEW.earning_id AND w.status <> 'RELEASED';
        IF reserved_amount + NEW.cents > reservation_amount OR earning_reserved + NEW.cents > earning_amount THEN
          RAISE EXCEPTION 'Funding allocation exceeds reservation or earning';
        END IF;
        RETURN NEW;
      END; $funding$`,
    'CREATE TRIGGER funding_guard_allocation BEFORE INSERT ON ' + q('withdrawal_allocation') +
      ' FOR EACH ROW EXECUTE FUNCTION ' + q('guard_allocation') + '()',

    // Financial event evidence must be inserted before the event finalizes.
    // Prevent later inserts into a committed movement/earning lineage.
    `CREATE FUNCTION ${q('guard_event_child')}() RETURNS trigger LANGUAGE plpgsql AS $funding$
      DECLARE finalized text;
      BEGIN
        SELECT result INTO finalized FROM ${q('event')} WHERE id=NEW.event_id FOR UPDATE;
        IF NOT FOUND OR finalized IS NOT NULL THEN RAISE EXCEPTION 'Funding event is missing or finalized'; END IF;
        RETURN NEW;
      END; $funding$`,
    ...['movement','earning','earning_root'].map(name =>
      'CREATE TRIGGER funding_guard_event_child BEFORE INSERT ON ' + q(name) +
      ' FOR EACH ROW EXECUTE FUNCTION ' + q('guard_event_child') + '()'),

    // Deferred checks evaluate the committed projection, not the initial
    // INSERT row. The transaction must finalize its idempotency record,
    // attach earning ancestry, and fully allocate the gross reservation.
    `CREATE FUNCTION ${q('check_complete')}() RETURNS trigger LANGUAGE plpgsql AS $funding$
      BEGIN
        CASE TG_TABLE_NAME
          WHEN 'event' THEN
            IF NOT EXISTS (SELECT 1 FROM ${q('event')} WHERE id=NEW.id AND result IS NOT NULL) THEN
              RAISE EXCEPTION 'Unfinalized funding event'; END IF;
          WHEN 'earning' THEN
            IF NOT EXISTS (SELECT 1 FROM ${q('earning_root')} WHERE event_id=NEW.event_id) THEN
              RAISE EXCEPTION 'Missing earning funding lineage'; END IF;
          WHEN 'withdrawal_reservation' THEN
            IF (SELECT COALESCE(sum(cents),0) FROM ${q('withdrawal_allocation')} WHERE withdrawal_id=NEW.id) <> NEW.gross_cents THEN
              RAISE EXCEPTION 'Incomplete gross funding reservation'; END IF;
          WHEN 'withdrawal_payout' THEN
            IF NOT EXISTS (SELECT 1 FROM ${q('withdrawal_reservation')} w WHERE w.id=NEW.withdrawal_id
              AND w.status='PAID' AND w.gross_cents=NEW.gross_cents) THEN
              RAISE EXCEPTION 'Incomplete paid withdrawal receipt'; END IF;
        END CASE;
        RETURN NULL;
      END; $funding$`,
    ...['event','earning','withdrawal_reservation','withdrawal_payout'].map(name =>
      'CREATE CONSTRAINT TRIGGER funding_check_complete AFTER INSERT ON ' + q(name) +
      ' DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ' + q('check_complete') + '()'),
  ];
}

