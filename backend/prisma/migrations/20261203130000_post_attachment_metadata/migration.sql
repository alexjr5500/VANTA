-- Additive, nullable; legacy posts require no backfill.
ALTER TABLE "Post" ADD COLUMN IF NOT EXISTS "attachmentMetadata" JSONB;
