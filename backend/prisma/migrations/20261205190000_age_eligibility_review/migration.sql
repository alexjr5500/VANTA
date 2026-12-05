CREATE TABLE "AgeEligibilityReview" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "claimedDob" TIMESTAMP(3) NOT NULL,
  "originalDob" TIMESTAMP(3) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "selfie" BYTEA,
  "identityDocument" BYTEA,
  "viewedBy" TEXT,
  "reviewedBy" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AgeEligibilityReview_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AgeEligibilityReview_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AgeEligibilityReview_status_check" CHECK ("status" IN ('PENDING','APPROVED','REJECTED','EXPIRED'))
);
CREATE UNIQUE INDEX "AgeEligibilityReview_userId_key" ON "AgeEligibilityReview"("userId");
CREATE INDEX "AgeEligibilityReview_status_expiresAt_idx" ON "AgeEligibilityReview"("status","expiresAt");
