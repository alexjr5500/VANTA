# Age-review operating policy — owner approval record

Owner approval received 2026-12-08. The VANTA CEO accepted the following operating policy. This record does not authorize production submissions or certify legal compliance, personnel training, or deployment readiness.

- Purpose: manual age eligibility review only; no advertising use, unauthorized sharing or automated facial recognition.
- Active evidence: erase on decision or after seven days pending; obsolete evidence is erased when account DOB changes or natural adulthood makes the case obsolete.
- Closed review metadata: maximum 90 days after closure, subject to documented legal and audit obligations. The proposed implementation purges closed, evidence-free, unheld rows in batches via the existing maintenance worker. Legacy expired records use creation time as a conservative retention bound. Active or anomalous evidence-bearing rows are not silently purged. Verified DOB corrections and tamper-evident audit logs are not deleted by this job; their separate lawful retention schedule remains an operational gate. Historical copies and provider snapshots follow their separate approved retention/hold inventory.
- Preservation: documented legal justification, narrow case scope, review every 30 days, distinct authorized senior approver for release. An overdue deadline is not release permission.
- Privacy owner: VANTA CEO. Reviewers must be trained, authorized, MFA-verified and have verification permissions.
- Custody: owner designated a custodian and a separate independent approver. Account identifiers are retained in the restricted owner record, not published in this public repository. Confirm actual account status, senior role, permission, recent MFA, separate human control and training before activation. No automatic role elevation.
- Rights: secure access, correction, deletion and complaint procedures. Verify ownership proportionately; never ask for or send evidence through ordinary email or messaging. Use short-lived authenticated, audited delivery where authorized; held evidence requires separately approved disclosure procedures.
- Keep all three age-review feature flags disabled until acceptance and separate explicit activation approval. Preserve existing restrictions. Rollback disables submissions and optional evidence access independently; existing cleanup and lawful holds continue.

## Acceptance evidence and open gates

- Owner-reported Dec 8 independent database restore: signature and checksum passed, 194 tables restored, zero AgeEligibilityReview rows, temporary recovery removed. Scheduled media transfer verified; independent media restore deferred.
- Production key presence, 64-hex format and separation from JWT verified by owner in Railway console. Sealed key; no value recorded.
- Synthetic physical Android submission, adult approval and rejection/restriction reported successful by owner. Outstanding: connectivity interruption, denied access and remaining on-device evidence-copy/held-access checks, no-sensitive-log confirmation.
- Verify this change's CI, production revision, scheduled maintenance and backup approval fingerprints before release. Verify production role/MFA checks, custody and training, privacy notice/support process, audit retention, backup/WAL/replica/provider retention inventory and rollback procedure. Never use real ID documents for QA.
