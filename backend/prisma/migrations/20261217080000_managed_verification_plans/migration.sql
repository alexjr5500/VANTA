-- Additive-only: preserve every subscription plan and all entitlement/order FKs.
ALTER TABLE "SubscriptionPlan"
  ADD COLUMN "catalogManaged" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "archivedAt" TIMESTAMP(3);

-- Only the four previously purchasable canonical plans are approved initially.
-- Other existing rows require explicit administrator review before they can be sold.
UPDATE "SubscriptionPlan"
SET "catalogManaged" = true
WHERE "id" IN ('plan_blue_1month', 'plan_blue_3months', 'plan_blue_6months', 'plan_gold_1year');
