CREATE TABLE "VAiConversation" (
  "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "title" TEXT NOT NULL DEFAULT 'New chat', "customTitle" BOOLEAN NOT NULL DEFAULT false,
  "archived" BOOLEAN NOT NULL DEFAULT false, "revision" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "VAiConversation_userId_archived_updatedAt_idx" ON "VAiConversation"("userId","archived","updatedAt");
CREATE INDEX "VAiConversation_expiresAt_idx" ON "VAiConversation"("expiresAt");
CREATE TABLE "VAiMessage" (
  "id" TEXT PRIMARY KEY, "conversationId" TEXT NOT NULL REFERENCES "VAiConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "position" INTEGER NOT NULL, "role" TEXT NOT NULL, "content" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'complete',
  CONSTRAINT "VAiMessage_role_check" CHECK ("role" IN ('user','assistant')),
  CONSTRAINT "VAiMessage_status_check" CHECK ("status" IN ('complete','interrupted')),
  CONSTRAINT "VAiMessage_position_check" CHECK ("position" >= 0)
);
CREATE UNIQUE INDEX "VAiMessage_conversationId_position_key" ON "VAiMessage"("conversationId","position");
CREATE TABLE "VAiMemoryPreference" (
  "userId" TEXT PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "enabled" BOOLEAN NOT NULL DEFAULT false, "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "VAiMemoryNote" (
  "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "content" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "VAiMemoryNote_userId_expiresAt_idx" ON "VAiMemoryNote"("userId","expiresAt");
CREATE INDEX "VAiMemoryNote_expiresAt_idx" ON "VAiMemoryNote"("expiresAt");
