-- AlterTable
ALTER TABLE "PostComment" ADD COLUMN     "place" TEXT,
ADD COLUMN     "pollEndsAt" TIMESTAMP(3),
ADD COLUMN     "pollOptions" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "ReplyVote" (
    "commentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "choice" INTEGER NOT NULL,

    CONSTRAINT "ReplyVote_pkey" PRIMARY KEY ("commentId","userId")
);

-- CreateTable
CREATE TABLE "ScheduledReply" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "parentId" TEXT,
    "content" TEXT NOT NULL,
    "place" TEXT,
    "pollOptions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "pollHours" INTEGER,
    "sendAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "retryAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScheduledReply_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReplyVote_commentId_choice_idx" ON "ReplyVote"("commentId", "choice");

-- CreateIndex
CREATE INDEX "ReplyVote_userId_idx" ON "ReplyVote"("userId");

-- CreateIndex
CREATE INDEX "ScheduledReply_sendAt_attempts_idx" ON "ScheduledReply"("sendAt", "attempts");

-- CreateIndex
CREATE INDEX "ScheduledReply_userId_postId_sendAt_idx" ON "ScheduledReply"("userId", "postId", "sendAt");

-- CreateIndex
CREATE INDEX "ScheduledReply_postId_idx" ON "ScheduledReply"("postId");

-- CreateIndex
CREATE INDEX "ScheduledReply_parentId_idx" ON "ScheduledReply"("parentId");

-- AddForeignKey
ALTER TABLE "ReplyVote" ADD CONSTRAINT "ReplyVote_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "PostComment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReplyVote" ADD CONSTRAINT "ReplyVote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduledReply" ADD CONSTRAINT "ScheduledReply_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduledReply" ADD CONSTRAINT "ScheduledReply_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduledReply" ADD CONSTRAINT "ScheduledReply_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "PostComment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ReplyVote" ADD CONSTRAINT "ReplyVote_choice_range" CHECK ("choice" BETWEEN 0 AND 3);
