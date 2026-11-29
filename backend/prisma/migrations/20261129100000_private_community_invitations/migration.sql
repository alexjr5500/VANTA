CREATE TABLE "CommunityInvitation" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "issuedById" TEXT NOT NULL,
    "targetUserId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CommunityInvitation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CommunityInvitation_tokenHash_key" ON "CommunityInvitation"("tokenHash");
CREATE INDEX "CommunityInvitation_conversationId_issuedById_createdAt_idx" ON "CommunityInvitation"("conversationId", "issuedById", "createdAt");
CREATE INDEX "CommunityInvitation_targetUserId_expiresAt_idx" ON "CommunityInvitation"("targetUserId", "expiresAt");
ALTER TABLE "CommunityInvitation" ADD CONSTRAINT "CommunityInvitation_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CommunityInvitation" ADD CONSTRAINT "CommunityInvitation_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CommunityInvitation" ADD CONSTRAINT "CommunityInvitation_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
