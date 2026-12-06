ALTER TABLE "AgeEligibilityReview"
  ADD COLUMN "heldAccessId" TEXT,
  ADD COLUMN "heldAccessBy" TEXT,
  ADD COLUMN "heldAccessSession" TEXT,
  ADD COLUMN "heldAccessPurpose" TEXT,
  ADD COLUMN "heldAccessExpiresAt" TIMESTAMP(3),
  ADD COLUMN "heldAccessApprovedBy" TEXT,
  ADD CONSTRAINT "AgeEligibilityReview_held_access_consistency" CHECK (
    ("heldAccessId" IS NULL AND "heldAccessBy" IS NULL AND "heldAccessSession" IS NULL AND "heldAccessPurpose" IS NULL AND "heldAccessExpiresAt" IS NULL AND "heldAccessApprovedBy" IS NULL)
    OR ("holdReference" IS NOT NULL AND "heldAccessId" IS NOT NULL AND "heldAccessBy" IS NOT NULL AND "heldAccessSession" IS NOT NULL AND "heldAccessPurpose" IS NOT NULL AND "heldAccessPurpose" IN ('LEGAL_CLAIM','REGULATORY_REQUEST','PRIVACY_ACCESS_REVIEW') AND "heldAccessExpiresAt" IS NOT NULL AND ("heldAccessApprovedBy" IS NULL OR "heldAccessApprovedBy" <> "heldAccessBy"))
  );
