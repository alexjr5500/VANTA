# Age eligibility review release gate

The dedicated implementation is now on PR #409. It includes an owner-only multipart endpoint, encrypted normalized JPEG evidence in a separate PostgreSQL table, a manual Admin Compliance queue, permission and MFA guards, atomic adult-DOB correction and audit append, owner status refresh, expiry sweep and deletion/export metadata integration. The generic verification upload guard is unchanged. The submission and decision endpoints remain disabled by default. No real ID documents should be collected until the release gates below pass.

Configuration: VANTA_AGE_REVIEW_ENABLED=true requires a dedicated VANTA_AGE_REVIEW_KEY containing 64 hex characters. Provision the secret independently of JWT and backups. Do not rotate it while live cases remain; first close or safely migrate cases. The seven-day pending expiry, immediate deletion of active evidence on decision, and 24-hour rejected retry delay are initial engineering defaults, not legal determinations. Backup expiry and evidence-hold handling, evidence copies for privacy access requests, privacy notice/retention approval, restoration testing, database integration and end-to-end Android review are still release blockers. The queue is limited to 100 oldest pending requests and rejects all decisions without prior evidence access by the same reviewer. No automated face match, document authentication or liveness guarantee is implemented; a trained reviewer must perform those checks independently.

The checklist below remains the acceptance standard, not a claim of completed QA.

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

Do not enable production submissions or represent this feature as production-verified until these gates pass.

## Logical backup evidence isolation (PR #415)

The daily online and offline production logical database dump commands exclude data in `public."AgeEligibilityReview"` while retaining the table definition. This intentionally excludes the whole review row, including metadata, rather than copying encrypted identity evidence into long-lived backup sets. Verified DOB corrections on User and audit records remain covered by ordinary backups. A restored account that is still underage may need to submit a fresh review; never restore access from a missing review. The encrypted online capture CI rehearses restoration with a synthetic review row and checks that the source row remains intact while the restored table is empty.

This does not erase older backups, PostgreSQL WAL/PITR, replicas or provider volume snapshots. Before enabling real submissions, verify the deployed backup runner revision, inventory older snapshots and backup copies, determine their retention and hold policies, and ensure restoration cannot reopen obsolete cases. Do not delete existing backups or legally held evidence to satisfy this gate. A separate approved hold process, evidence access/export procedure, notice/retention policy, and physical Android reviewer/owner acceptance remain required. Keep VANTA_AGE_REVIEW_ENABLED=false until these are verified; a dedicated key alone is not approval to collect identity documents.
