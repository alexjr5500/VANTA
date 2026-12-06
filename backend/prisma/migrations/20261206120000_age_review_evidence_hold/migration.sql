ALTER TABLE "AgeEligibilityReview"
  ADD COLUMN "holdReference" TEXT,
  ADD COLUMN "holdReason" TEXT,
  ADD COLUMN "holdPlacedBy" TEXT,
  ADD COLUMN "holdReviewAt" TIMESTAMP(3),
  ADD COLUMN "heldSelfie" BYTEA,
  ADD COLUMN "heldIdentityDocument" BYTEA,
  ADD CONSTRAINT "AgeEligibilityReview_hold_consistency" CHECK (
    ("holdReference" IS NULL AND "holdReason" IS NULL AND "holdPlacedBy" IS NULL AND "holdReviewAt" IS NULL AND "heldSelfie" IS NULL AND "heldIdentityDocument" IS NULL)
    OR ("holdReference" IS NOT NULL AND "holdReason" IS NOT NULL AND "holdReason" IN ('LEGAL_CLAIM','REGULATORY_REQUEST') AND "holdPlacedBy" IS NOT NULL AND "holdReviewAt" IS NOT NULL AND "heldSelfie" IS NOT NULL AND "heldIdentityDocument" IS NOT NULL)
  );

-- A held row cannot be removed by an accidental delete or cascading user delete.
-- Account anonymization keeps the row until an explicitly audited release.
CREATE FUNCTION vanta_guard_age_review_hold_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."holdReference" IS NOT NULL THEN
    RAISE EXCEPTION 'Preserved age review requires authorized release';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER vanta_age_review_hold_delete
BEFORE DELETE ON "AgeEligibilityReview"
FOR EACH ROW EXECUTE FUNCTION vanta_guard_age_review_hold_delete();
