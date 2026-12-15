CREATE TABLE "DeviceAccountRoster" (
    "id" TEXT NOT NULL,
    "secretHash" TEXT NOT NULL,
    "activeSessionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DeviceAccountRoster_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DeviceAccountRoster_secretHash_key" ON "DeviceAccountRoster"("secretHash");
CREATE INDEX "DeviceAccountRoster_expiresAt_idx" ON "DeviceAccountRoster"("expiresAt");

CREATE TABLE "DeviceAccountMembership" (
    "rosterId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DeviceAccountMembership_pkey" PRIMARY KEY ("rosterId", "userId")
);
CREATE UNIQUE INDEX "DeviceAccountMembership_sessionId_key" ON "DeviceAccountMembership"("sessionId");
ALTER TABLE "DeviceAccountMembership" ADD CONSTRAINT "DeviceAccountMembership_rosterId_fkey"
    FOREIGN KEY ("rosterId") REFERENCES "DeviceAccountRoster"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DeviceAccountMembership" ADD CONSTRAINT "DeviceAccountMembership_sessionId_fkey"
    FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;
