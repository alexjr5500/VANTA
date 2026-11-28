CREATE TABLE "SandboxFinanceOperation" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "kind" TEXT NOT NULL,
 "subjectId" TEXT NOT NULL,
 "ownerId" TEXT NOT NULL,
 "actorId" TEXT NOT NULL,
 "amountCents" INTEGER NOT NULL CHECK ("amountCents" > 0),
 "currency" TEXT NOT NULL,
 "state" TEXT NOT NULL DEFAULT 'RESERVED',
 "providerId" TEXT,
 "evidence" JSONB,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "SandboxFinanceOperation_kind_providerId_key" ON "SandboxFinanceOperation"("kind","providerId");
CREATE INDEX "SandboxFinanceOperation_kind_subjectId_state_idx" ON "SandboxFinanceOperation"("kind","subjectId","state");
CREATE INDEX "SandboxFinanceOperation_ownerId_createdAt_idx" ON "SandboxFinanceOperation"("ownerId","createdAt");
