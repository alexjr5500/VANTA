ALTER TABLE "AgeEligibilityReview"
  ADD COLUMN "holdOverdueNotifiedAt" TIMESTAMP(3),
  ADD CONSTRAINT "AgeEligibilityReview_hold_monitor_consistency"
  CHECK ("holdOverdueNotifiedAt" IS NULL OR ("holdReference" IS NOT NULL AND "holdReviewAt" IS NOT NULL AND "holdOverdueNotifiedAt" >= "holdReviewAt"));

CREATE INDEX "AgeEligibilityReview_hold_due_idx"
  ON "AgeEligibilityReview" ("holdReviewAt", "id")
  WHERE "holdReference" IS NOT NULL AND "holdOverdueNotifiedAt" IS NULL;
CREATE INDEX "AgeEligibilityReview_hold_queue_idx"
  ON "AgeEligibilityReview" ("holdReviewAt", "id")
  WHERE "holdReference" IS NOT NULL;
