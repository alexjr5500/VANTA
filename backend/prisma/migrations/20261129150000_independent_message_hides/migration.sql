-- Independent local deletion; preserve legacy data during rollout.
CREATE TABLE "MessageHide" (
  "messageId" TEXT NOT NULL, "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MessageHide_pkey" PRIMARY KEY ("messageId", "userId"),
  CONSTRAINT "MessageHide_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "MessageHide_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "MessageHide_userId_messageId_idx" ON "MessageHide"("userId", "messageId");
INSERT INTO "MessageHide" ("messageId", "userId") SELECT m."id", m."deletedFor"
FROM "Message" m JOIN "User" u ON u."id" = m."deletedFor" ON CONFLICT DO NOTHING;
