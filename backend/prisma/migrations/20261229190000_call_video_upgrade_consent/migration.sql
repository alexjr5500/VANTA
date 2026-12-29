-- Additive; existing direct call records and voice calls are preserved.
ALTER TABLE "CallSession"
  ADD COLUMN "videoUpgradeRequestId" TEXT,
  ADD COLUMN "videoUpgradeRequesterId" TEXT,
  ADD COLUMN "videoUpgradeExpiresAt" TIMESTAMP(3),
  ADD COLUMN "videoUpgradeAcceptedAt" TIMESTAMP(3);
