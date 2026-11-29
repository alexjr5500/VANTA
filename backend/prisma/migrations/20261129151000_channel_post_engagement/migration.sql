CREATE TABLE "ChannelPostView" (
  "messageId" TEXT NOT NULL, "userId" TEXT NOT NULL,
  "viewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ChannelPostView_pkey" PRIMARY KEY ("messageId", "userId"),
  CONSTRAINT "ChannelPostView_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ChannelPostView_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ChannelPostView_userId_viewedAt_idx" ON "ChannelPostView"("userId", "viewedAt");
CREATE TABLE "ChannelPostComment" (
  "id" TEXT NOT NULL, "messageId" TEXT NOT NULL, "userId" TEXT NOT NULL,
  "content" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ChannelPostComment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ChannelPostComment_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ChannelPostComment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ChannelPostComment_messageId_createdAt_id_idx" ON "ChannelPostComment"("messageId", "createdAt", "id");
CREATE INDEX "ChannelPostComment_userId_idx" ON "ChannelPostComment"("userId");
