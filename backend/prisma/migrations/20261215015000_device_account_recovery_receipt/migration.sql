ALTER TABLE "DeviceAccountRoster"
 ADD COLUMN "recoveryHash" TEXT,
 ADD COLUMN "recoverySourceSessionId" TEXT,
 ADD COLUMN "recoveryTargetTokenHash" TEXT,
 ADD COLUMN "recoveryExpiresAt" TIMESTAMP(3);
