-- Additive migration: existing User IDs, usernames, balances and relations
-- are not modified. Assignment also covers raw SQL and every registration
-- provider, not just one application signup handler.
BEGIN;

-- Serialize installation with concurrent account creation. The transaction
-- rolls back completely on a lock timeout or assignment failure.
SET LOCAL lock_timeout = '10s';
LOCK TABLE "User" IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE "UserUid" (
  "userId" TEXT NOT NULL,
  "uid" VARCHAR(12) NOT NULL,
  CONSTRAINT "UserUid_pkey" PRIMARY KEY ("userId"),
  CONSTRAINT "UserUid_uid_format" CHECK ("uid" ~ '^[1-9][0-9]{11}$'),
  CONSTRAINT "UserUid_userId_fkey" FOREIGN KEY ("userId")
    REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "UserUid_uid_key" ON "UserUid"("uid");

-- Use PostgreSQL's cryptographically random v4 UUID bits, rejecting values
-- outside the 900-billion-element range to avoid modulo bias. The unique
-- index arbitrates simultaneous registrations; retry only candidate clashes.
CREATE FUNCTION assign_vanta_user_uid(account_id TEXT) RETURNS VOID
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  bits BIGINT;
  candidate TEXT;
  attempt INTEGER;
BEGIN
  FOR attempt IN 1..100 LOOP
    bits := ('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))::bit(40)::bigint;
    IF bits >= 900000000000 THEN CONTINUE; END IF;
    candidate := (bits + 100000000000)::text;
    INSERT INTO "UserUid" ("userId", "uid") VALUES (account_id, candidate)
      ON CONFLICT ("uid") DO NOTHING;
    IF FOUND THEN RETURN; END IF;
  END LOOP;
  RAISE EXCEPTION 'Could not allocate VANTA UID';
END;
$$;

CREATE FUNCTION assign_vanta_user_uid_on_insert() RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
BEGIN
  IF NEW."status" <> 'DELETED' THEN
    PERFORM assign_vanta_user_uid(NEW."id");
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "User_assign_vanta_uid"
AFTER INSERT ON "User"
FOR EACH ROW EXECUTE FUNCTION assign_vanta_user_uid_on_insert();

-- Backfill in the same transaction so no account can slip between installation
-- and trigger activation.
DO $$
DECLARE account RECORD;
BEGIN
  FOR account IN SELECT "id" FROM "User" WHERE "status" <> 'DELETED' LOOP
    PERFORM assign_vanta_user_uid(account."id");
  END LOOP;
END;
$$;

-- Existing UID cannot be changed, even by an accidental database update.
CREATE FUNCTION reject_vanta_uid_change() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."uid" IS DISTINCT FROM OLD."uid" THEN
    RAISE EXCEPTION 'VANTA UID is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "UserUid_immutable"
BEFORE UPDATE ON "UserUid"
FOR EACH ROW EXECUTE FUNCTION reject_vanta_uid_change();

-- VANTA keeps anonymized User rows for mandatory ledgers/audit history.
-- Erase their shareable identifier on final deletion, but preserve it
-- through reversible deactivation, suspension and username changes.
CREATE FUNCTION erase_vanta_uid_on_account_deletion() RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
BEGIN
  IF NEW."status" = 'DELETED' AND OLD."status" IS DISTINCT FROM NEW."status" THEN
    DELETE FROM "UserUid" WHERE "userId" = NEW."id";
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "User_erase_vanta_uid"
AFTER UPDATE OF "status" ON "User"
FOR EACH ROW EXECUTE FUNCTION erase_vanta_uid_on_account_deletion();

COMMIT;
