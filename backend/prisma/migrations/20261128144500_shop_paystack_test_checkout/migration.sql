CREATE TABLE "ShopPaystackCheckout" (
"id" TEXT NOT NULL,"orderId" TEXT NOT NULL,"payerId" TEXT NOT NULL,"product" TEXT NOT NULL,"email" TEXT NOT NULL,"reference" TEXT NOT NULL,"amountCents" INTEGER NOT NULL,"checkoutUrl" TEXT,"providerPaymentId" TEXT,"paidAt" TIMESTAMP(3),"settledAt" TIMESTAMP(3),"expiresAt" TIMESTAMP(3) NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT "ShopPaystackCheckout_pkey" PRIMARY KEY("id"));
CREATE UNIQUE INDEX "ShopPaystackCheckout_orderId_key" ON "ShopPaystackCheckout"("orderId");
CREATE UNIQUE INDEX "ShopPaystackCheckout_reference_key" ON "ShopPaystackCheckout"("reference");
CREATE UNIQUE INDEX "ShopPaystackCheckout_providerPaymentId_key" ON "ShopPaystackCheckout"("providerPaymentId");
CREATE INDEX "ShopPaystackCheckout_payerId_createdAt_idx" ON "ShopPaystackCheckout"("payerId","createdAt");
