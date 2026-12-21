-- Closure is independent of the human review timestamp.
ALTER TABLE "AgeEligibilityReview" ADD COLUMN "closedAt" TIMESTAMP(3);
-- Legacy expiry could have followed a DOB change; creation is a conservative
-- retention bound when the actual closure was not recorded.
UPDATE "AgeEligibilityReview" SET "closedAt" = CASE
  WHEN "status" IN ('APPROVED', 'REJECTED') THEN COALESCE("reviewedAt", "createdAt")
  WHEN "status" = 'EXPIRED' THEN "createdAt"
END WHERE "status" IN ('APPROVED', 'REJECTED', 'EXPIRED');
CREATE INDEX "AgeEligibilityReview_status_closedAt_idx" ON "AgeEligibilityReview"("status", "closedAt");
