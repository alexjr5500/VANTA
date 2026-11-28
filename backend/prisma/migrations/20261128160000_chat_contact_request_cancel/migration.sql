-- Preserve request history and the existing unique sender/recipient policy.
ALTER TABLE "ChatContactRequest" DROP CONSTRAINT "ChatContactRequest_status_check";
ALTER TABLE "ChatContactRequest" ADD CONSTRAINT "ChatContactRequest_status_check" CHECK ("status" IN ('PENDING','ACCEPTED','DECLINED','CANCELLED'));
