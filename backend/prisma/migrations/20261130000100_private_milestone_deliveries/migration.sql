ALTER TABLE "NotificationPreferences" ADD COLUMN "birthdayAlerts" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "anniversaryAlerts" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "milestoneTimeZone" TEXT NOT NULL DEFAULT 'UTC';
CREATE TABLE "MilestoneDelivery" (
  "userId" TEXT NOT NULL, "referenceKey" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MilestoneDelivery_pkey" PRIMARY KEY ("userId", "referenceKey"),
  CONSTRAINT "MilestoneDelivery_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "MilestoneDelivery" ("userId", "referenceKey", "createdAt")
SELECT "userId", "referenceKey", "createdAt" FROM "Notification"
WHERE "type" = 'milestone' AND "referenceKey" ~ '^(birthday|anniversary):[0-9]{4}$'
ON CONFLICT DO NOTHING;
