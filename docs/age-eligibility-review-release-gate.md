# Age eligibility review release gate

The restricted account screen now provides a review entry point instead of directing a date-of-birth dispute to email. It currently shows the requirements and an explicit unavailable status. It does not collect documents, submit requests, or alter eligibility. This is intentionally incomplete: the existing identity upload guard in `backend/src/services/cloudinary-storage-config.ts` blocks verification documents until private reviewer access exists.

## Required implementation before enabling submissions

- Allow an authenticated underage account to access only its own dedicated age-review submission and status endpoints. Do not broaden the recovery allowlist to generic uploads or other authenticated features. Keep the existing one-time age declaration rule.
- Require the claimed correct date of birth, a current selfie, and a valid government-issued photo ID with date of birth. Explain the purpose, permitted evidence, processing and retention before collection. Never ask for someone else's ID or unnecessary document fields.
- Use a purpose-specific private evidence store with encryption, bounded image validation, authenticated upload, ownership checks, narrowly scoped reviewer access and no public or long-lived bearer URLs. Do not enable the generic verification-upload path or send evidence by ordinary email. Avoid biometric templates or automated face matching unless separately assessed and approved; a selfie is evidence for authorized human review.
- Persist the review and its evidence atomically, with one open request per account, abuse controls and idempotency. Return a real receipt only after successful persistence. Expose pending, in-review, approved and rejected status to the owner.
- Provide a separate age review queue to authorized reviewers, with admin MFA, least-privilege permission checks and audit events that contain no image, ID number, DOB or sensitive evidence URL. Never treat a badge purchase, payment, file upload or client flag as proof of eligibility.
- A reviewer must compare the evidence and confirm the verified DOB against the server's adult eligibility rule before an audited, atomic correction of the account DOB. A rejected, pending, incomplete or genuinely underage review must not grant access. Refresh session eligibility after a decision; retain all unrelated moderation restrictions.
- Set a justified evidence retention period, erase evidence when no longer needed (including rejected and abandoned requests), and integrate account deletion, privacy export, evidence holds and backup expiry with the existing privacy controls. Do not retain evidence in client storage, telemetry or logs.
- Keep the existing privacy-support contact visible independently of age appeals. Keep the UI in VANTA theme colors.

## Acceptance checks

1. Restricted account opens the review entry on web and Android without invoking email.
2. Missing evidence, invalid MIME, oversized files and invalid DOB are rejected; upload/storage outage returns a clear retryable failure with no false receipt.
3. A valid submission creates exactly one private, durable request; reload shows its status.
4. Another account, anonymous user, unauthorized reviewer and public media routes cannot access evidence. Ordinary VANTA APIs and sockets remain blocked for underage accounts.
5. Authorized reviewer can securely inspect evidence, reject or approve after verifying adulthood; all actions are audited without sensitive payloads.
6. Rejected or pending reviews never unlock an account. A verified adult can regain access after approval, unless otherwise restricted.
7. Retention and deletion tests demonstrate private evidence cleanup and fail-closed behavior; use synthetic documents only in QA.

Do not represent the current UI as a functioning evidence submission flow or release it as a completed age-review feature until these gates pass.
