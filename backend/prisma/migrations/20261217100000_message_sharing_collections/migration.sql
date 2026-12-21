ALTER TABLE "Message" ADD COLUMN "forwarded" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "SavedChatPost" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SavedChatPost_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SavedChatPost_kind_check" CHECK ("kind" IN ('BOOKMARK', 'SAVED'))
);
CREATE UNIQUE INDEX "SavedChatPost_userId_messageId_kind_key" ON "SavedChatPost"("userId", "messageId", "kind");
CREATE INDEX "SavedChatPost_userId_kind_createdAt_idx" ON "SavedChatPost"("userId", "kind", "createdAt");
CREATE INDEX "SavedChatPost_messageId_idx" ON "SavedChatPost"("messageId");
ALTER TABLE "SavedChatPost" ADD CONSTRAINT "SavedChatPost_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SavedChatPost" ADD CONSTRAINT "SavedChatPost_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;
