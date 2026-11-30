-- Persist pinned live chat across instances and restarts.
ALTER TABLE "LiveStream" ADD COLUMN "pinnedMessageId" TEXT;
