CREATE TABLE IF NOT EXISTS "PostPublicationReceipt" (
  "authorId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "clientId" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "resultId" TEXT NOT NULL,
  "resultType" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PostPublicationReceipt_pkey" PRIMARY KEY ("authorId", "clientId")
);
