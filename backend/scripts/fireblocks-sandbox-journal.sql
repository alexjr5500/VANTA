-- Manual provisioning only, on a dedicated sandbox PostgreSQL server.
-- Never run through the application Prisma migration or application role.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'vanta_custody_sandbox' THEN
    RAISE EXCEPTION 'Wrong custody database';
  END IF;
END $$;
CREATE SCHEMA custody_sandbox;
CREATE TABLE custody_sandbox.nonces (
  nonce text PRIMARY KEY CHECK (nonce ~ '^[a-f0-9]{32}$'),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE custody_sandbox.requests (
  invoice_id text PRIMARY KEY CHECK (invoice_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  external_tx_id text NOT NULL UNIQUE CHECK (external_tx_id ~ '^vanta-sbx-[a-f0-9]{40}$'),
  payload text NOT NULL CHECK (octet_length(payload) <= 16384),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE custody_sandbox.observations (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  invoice_id text NOT NULL REFERENCES custody_sandbox.requests(invoice_id),
  evidence text NOT NULL CHECK (octet_length(evidence) <= 16384),
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX ON custody_sandbox.observations(invoice_id, id);
REVOKE ALL ON SCHEMA custody_sandbox FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA custody_sandbox FROM PUBLIC;
-- Provision a separate non-owner runtime role, grant USAGE on schema,
-- SELECT and INSERT on these tables, and USAGE on observations_id_seq.
-- Do not grant UPDATE, DELETE, TRUNCATE, CREATE, or ownership.
COMMIT;
