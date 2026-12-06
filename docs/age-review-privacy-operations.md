# Age-review privacy operations — proposed release procedure

Status: draft for accountable privacy/security owner approval. This document is not evidence that the procedures are implemented or tested. Keep production submissions disabled until the release gate is satisfied.

## Evidence collection and notice

Only a claimant who says their recorded date of birth is incorrect and who meets VANTA's minimum age may submit their own current selfie, government photo ID and claimed date of birth through the dedicated authenticated form. The purpose is manual age eligibility review, not badge verification, advertising, or automated biometric recognition. Do not collect additional documents unless necessary and approved. Never request identity images by email or messaging. The current active-store default is deletion on decision or after seven days; obsolete cases are also erased after a DOB change. The owner must approve the retention rationale, metadata retention schedule, any lawful exceptions, and notice before collection.

## Privacy access

The existing export contains age-review metadata only. For an evidence-copy request, support may receive the request (not identity images) via the published privacy contact. Verify requester identity and account ownership using an approved, proportionate secure method, log only request identifiers and outcomes, and refer to the designated privacy reviewer. Do not send images by ordinary email, include them in general exports, or disclose them through a public link. Build and test a separate authenticated, short-lived, non-cacheable delivery mechanism with least privilege, audit, expiry and revocation; independently verify the recipient and disclose only their evidence. If evidence has already been erased, explain this rather than recreating it. Establish a response process for access, rectification, erasure and restrictions on processing; approve timelines and exceptions before launch. Do not promise a copy mechanism until operational.

## Preservation and holds

A designated privacy/legal owner must assess a preservation request before evidence is destroyed, record the legal basis, scope, case ID, authorized custodian, review date and release criteria without copying sensitive data into logs. The current sweep/decision/account-deletion paths do not implement a case-specific hold. Before activation, implement transactional, narrowly scoped hold enforcement across these paths, isolate held ciphertext from normal reviewer access, restrict release to separately authorized audited roles, and verify expiry/release cleanup. Test races with approval, rejection, account deletion and sweep; do not simply disable the global retention worker. Do not prolong retention or preserve unrelated cases without justification.

## Backup and restoration

PR #415 excludes the entire AgeEligibilityReview table data from logical backups while retaining its schema. Keep the dedicated evidence key out of backups, backup workers and logs. Confirm the actual pinned backup revision and matching expected SHA; review the first successful scheduled capture and independent restore receipt. Inventory older logical copies, provider snapshots, WAL/PITR, replicas and other restore paths; record their retention and applicable holds. No unverified or legally held backup deletion. Require an approved restore procedure that prevents stale reviews from reopening or unlocking accounts, and revalidate current account eligibility and moderation before normal traffic. A missing review does not authorize access.

## Owner acceptance record (all pending unless separately evidenced)

- Approved purpose/notice, metadata and evidence retention schedule, privacy owner and trained reviewers.
- Secure evidence access delivery and hold implementation with synthetic regression evidence.
- Production backup worker revision, scoped credential/role check, first verified capture, independent restore and remaining backup inventory.
- Dedicated sealed encryption key confirmed without disclosure; verify valid format in runtime using only a boolean result.
- Physical Android synthetic owner and reviewer acceptance, including pending/rejected denial, verified adult recovery, no evidence in logs, and loss of connectivity.
- Explicit production activation and rollback approval; verify enabled status using synthetic cases only. Never collect real documents for QA.

If any gate fails, keep VANTA_AGE_REVIEW_ENABLED=false. Preserve existing age restrictions and offer the published privacy-support contact without soliciting documents.

## Preservation implementation candidate

The candidate migration keeps a separately encrypted preservation copy in the same backup-excluded age-review table. Senior CEO/SUPER_ADMIN roles with verified admin MFA and verification permission can place a hold for a legal claim or regulatory request using the dedicated endpoint. The system generates an opaque reference and a 30-day review date; that date is an operational review deadline, not permission to automatically destroy held material. Release requires another authorized senior administrator, the exact reference and confirmation. Both actions append tamper-evident audit events. Ordinary review APIs never select the held columns; ordinary review decisions and expiry erase the active evidence, not the preserved copy. Anonymization removes the ordinary evidence while retaining the held row; the database refuses deletion of a held row. Release removes the preservation copy and deletes the remaining review if the account was anonymized. Resubmission is blocked while a hold exists to avoid overwriting the preserved case. An approved reviewer may still complete an existing valid review.

This is a candidate, not an approved legal procedure. Outstanding: designated custodian approval, a secure evidence-copy delivery/custodian access mechanism, an overdue-hold review queue and independent operational acceptance. Ensure database administrator access is appropriately restricted; the deletion trigger does not constrain privileged DDL/TRUNCATE or physical backup retention.

## Evidence-copy implementation candidate

The independently disabled-by-default VANTA_AGE_EVIDENCE_COPY_ENABLED flag controls owner evidence delivery. A currently restricted account with an unexpired pending case and unchanged original DOB can request its own normalized images from the exact authenticated recovery endpoint. The database binds the request to the authenticated session, with expiry at the earlier of ten minutes or the case deadline. A senior MFA-verified reviewer must independently confirm the recipient and request before approving; the same session can then consume the authorization once. Owner cancellation and senior revocation clear it. Decisions, obsolete-case cleanup and account anonymization clear the grant; it cannot release or copy held evidence. No public URL or general export artifact is created. The transient owner UI offers explicit image downloads and clears its in-memory display on expiry or leaving the view. The requester may retain downloaded copies on their own device. The request/reference alone is not proof of identity. Approval requires an independently approved recipient-verification procedure; request references must never be treated as bearer credentials.

This candidate is intentionally limited to active evidence. Access after expiry, held-evidence access, and requests by people without an eligible session still require an independently approved privacy support process. Both the UI and backend must pass CI and physical-device acceptance before activation. No real identity documents for testing.

## Automated hold monitoring candidate

The existing five-minute maintenance schedule also checks preservation deadlines independently of the appeal and evidence-copy flags. Each run locks at most 20 overdue, unnotified rows using PostgreSQL SKIP LOCKED, then atomically records one durable overdue marker and a tamper-evident audit event per case. Concurrent replicas cannot notify the same deadline twice; failures roll back and retry. The worker logs only aggregate counts. The senior MFA-protected admin queue shows total and overdue counts and the oldest 100 hold references, reason categories and review dates; it never returns identity images, account identifiers or birth dates. The admin page refreshes the queue once per minute while visible.

An overdue deadline is not permission to release or erase evidence. The monitor does not change a hold's deadline, approval state or ciphertext, and operates even while submissions are disabled. Custodians must document their assessment and use the independent release process when legally appropriate. The audit reminder and admin dashboard are not proof of external notification delivery; a designated owner must monitor the queue and review any failure warnings. External alert routing and hold-renewal policy remain separate operational requirements. Verify concurrent workers, restricted access, unchanged ciphertext and release cleanup using synthetic cases before rollout.

## Held-evidence access candidate

VANTA_AGE_HELD_ACCESS_ENABLED defaults to false independently of ordinary appeals and owner copy delivery. Only senior administrators with current admin MFA and verification permission may request a case-specific preservation access grant, using the existing hold reference and a purpose matching the hold or an approved privacy-access review. A distinct senior administrator must verify necessity and approve; the original requester and session alone can consume it once within five minutes. The recipient cannot access their own preserved case. Redemption rechecks the approver's current senior status, decrypts only the held copy, atomically consumes the grant, and audits the action. Revocation or hold release invalidates the grant. The UI clears its transient view after one minute or when leaving the view. No automatic appeal approval, ordinary owner download of held material, public URL, or authority for onward disclosure is created. Browser screenshots or copies cannot be technically prevented.

This is an internal custody inspection mechanism, not a verified external delivery mechanism. Privacy support must separately approve identity verification, lawful disclosure, secure delivery of held evidence when required and custodian designation. Both admins must have legitimate separate accounts and review authorization. Verify the grant's isolation, expiry, independent approval, revocation, hold release and single-use behavior with synthetic images before enabling. External alert routing, backup execution/restore evidence, physical Android acceptance and policy approval remain outstanding.
