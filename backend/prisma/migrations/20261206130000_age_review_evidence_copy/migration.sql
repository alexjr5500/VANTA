ALTER TABLE "AgeEligibilityReview"
  ADD COLUMN "copyRequestId" TEXT,
  ADD COLUMN "copySessionId" TEXT,
  ADD COLUMN "copyExpiresAt" TIMESTAMP(3),
  ADD COLUMN "copyApprovedBy" TEXT,
  ADD CONSTRAINT "AgeEligibilityReview_copy_consistency" CHECK (
    ("copyRequestId" IS NULL AND "copySessionId" IS NULL AND "copyExpiresAt" IS NULL AND "copyApprovedBy" IS NULL)
    OR ("copyRequestId" IS NOT NULL AND "copySessionId" IS NOT NULL AND "copyExpiresAt" IS NOT NULL)
  );
