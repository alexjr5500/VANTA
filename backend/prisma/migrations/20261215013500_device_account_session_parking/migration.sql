ALTER TABLE "Session" ADD COLUMN "deviceAccountParked" BOOLEAN NOT NULL DEFAULT false;
-- Existing preview roster members other than the active session must not be
-- usable as normal bearer sessions after the migration.
UPDATE "Session" s SET "deviceAccountParked" = true, "expiresAt" = LEAST(s."expiresAt", CURRENT_TIMESTAMP)
FROM "DeviceAccountMembership" m JOIN "DeviceAccountRoster" r ON r."id" = m."rosterId"
WHERE s."id" = m."sessionId" AND r."activeSessionId" <> s."id";
