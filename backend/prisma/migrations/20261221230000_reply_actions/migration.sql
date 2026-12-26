CREATE TABLE "ReplyAction" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "commentId" TEXT NOT NULL REFERENCES "PostComment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "kind" TEXT NOT NULL CHECK ("kind" IN ('view', 'save', 'repost')),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "ReplyAction_userId_commentId_kind_key" ON "ReplyAction"("userId", "commentId", "kind");
CREATE INDEX "ReplyAction_commentId_kind_idx" ON "ReplyAction"("commentId", "kind");
CREATE INDEX "ReplyAction_userId_kind_createdAt_id_idx" ON "ReplyAction"("userId", "kind", "createdAt", "id");
