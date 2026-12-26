-- CreateTable
CREATE TABLE "CreatorOffer" (
    "creatorId" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "listed" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CreatorOffer_pkey" PRIMARY KEY ("creatorId")
);

-- CreateTable
CREATE TABLE "MemberUpdate" (
    "id" TEXT NOT NULL,
    "creatorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MemberUpdate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MemberComment" (
    "id" TEXT NOT NULL,
    "updateId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MemberComment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MemberUpdate_creatorId_id_idx" ON "MemberUpdate"("creatorId", "id");

-- CreateIndex
CREATE INDEX "MemberComment_updateId_id_idx" ON "MemberComment"("updateId", "id");

-- CreateIndex
CREATE INDEX "MemberComment_authorId_idx" ON "MemberComment"("authorId");

-- AddForeignKey
ALTER TABLE "CreatorOffer" ADD CONSTRAINT "CreatorOffer_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MemberUpdate" ADD CONSTRAINT "MemberUpdate_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MemberComment" ADD CONSTRAINT "MemberComment_updateId_fkey" FOREIGN KEY ("updateId") REFERENCES "MemberUpdate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MemberComment" ADD CONSTRAINT "MemberComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

