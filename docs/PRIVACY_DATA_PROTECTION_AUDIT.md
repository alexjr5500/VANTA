# Phase 2 — privacy and data protection

Scope: source-level review of main at de453e3e662491627efcdc769695579f7e49f8a8 and proposed changes in PR 378. **Not production validation or legal certification.** No production account deletion, permission changes, provider activation or secret access performed.

## Findings and fixes

| Area | Evidence and proposed remediation | Remaining release evidence |
|---|---|---|
| Registration | AuthExperience previously checked terms only in client. Email and OAuth registration now reject missing/false acceptance and stale policy version, and create Terms/Privacy acknowledgments as nested records in account creation. Privacy acknowledgment is not optional marketing consent. | CI, both registration paths, stale frontend during rolling deployments, all API clients, owner-approved policy version and archival. |
| GoMine | AnalyticsWrapper isolates third-party script to signed-out /download and marketing grant; AndroidDownload requires both grants for optional download events. Previously registration code alone recorded a linked event. Now requires explicit campaign checkbox plus both device grants in frontend and strict boolean campaign permission in API. | Actual iframe visit visibility, traffic acceptance/rejection/revocation, account changes, direct endpoint submissions, consent evidence, historical records, marketing revocation and supplier agreement. Campaign totals may decrease. |
| Request logging | Morgan previously used combined/dev, exposing query strings/referrers. Now minimal method/status/duration only; frontend uses no-referrer and expands sensitive analytics route exclusions. | Inspect infrastructure logs and other telemetry sinks; review OAuth URL query PII/ticket removal, HTTP telemetry, analytics path sanitization and historical log retention. |
| Account deletion | Settings previously called a legacy two-update soft deletion. Now routes into the existing auditable GDPR scheduling flow and tells the user it is recoverable during grace period. Full deletion now removes raw AnalyticsEvent rows linked to the account. Canonical financial ledger is retained. | Confirm scheduler, concurrent cancellation, atomic claims, export/media retries, anonymous and secondary identifiers, legacy soft-deleted accounts, provider subscription cancellation and lawful financial/evidence retention. Do not enable irreversible sweeps until validated. |
| Consent | Analytics routes check authenticated consent records and fail closed; Privacy Center stores append-only preference records; anonymous headers reflect local choices. | Review NOT_SET semantics, granular preferences, cross-tab revocation, direct analytics service callers, AI and ad tracking, unsubscribe/suppression, separate evidence of campaign consent. |
| Data collection | User/profile, date of birth, content, messaging, sessions, security events, payments, verification, preferences, analytics, push, location and media are identifiable categories. Data export uses an explicit account select. | Field-by-field necessity and legal basis, sensitive KYC, AI data and prompt retention, public DOB visibility, log and backup lifecycle, provider deletion, storage of generated export files and production configuration. |

## Preliminary third-party dependency inventory (manifest evidence, not proof of runtime processing)

- Web: Vercel Analytics and Speed Insights; GoMine script; Supabase client; LiveKit; Socket.IO. UI libraries and Three.js are dependencies, not automatically processors.
- Backend: Cloudinary, Firebase Admin, LiveKit server SDK, Stripe, web-push; PostgreSQL/Prisma and Redis. Payment, authentication/OAuth, email, AI and storage provider adapters require separate configuration and runtime inventory. No claims that every listed integration is active.
- Android: Firebase Messaging (BOM 34.5.0), Play Services Location 21.3.0, AndroidX Core; WebView loads the web app. Check full merged release manifest, transitive dependencies and SDK versions, provider terms and actual network destinations. 
- Android permissions in source manifest: internet/network state, modify audio, camera/microphone, coarse/fine location, notification/vibration, media images/video/selected media and legacy external storage through API 32. Backups disabled and cleartext disabled. MainActivity requests notification permission on startup and obtains an FCM token; assess explicit opt-in and token initialization before sign-in, without breaking existing calls. Location and gallery permission paths need physical-device testing. No permission removed without proving feature necessity.

## Retention and enforcement blockers

- No caller of processPendingDeletions or permanentlyDeleteExpiredAccounts was located in inspected production scheduler source. Establish a bounded, distributed, race-safe worker and retryable media cleanup; verify existing overdue records on synthetic staging only. Do not run deletions against real accounts to test this.
- Existing deletion worker preserves financial/compliance records, unknown uploads and evidence; media deletion occurs after DB commit with logged failures. Define classification and retry policy before activation. Reconcile legacy status DELETED accounts and backup restoration suppression.
- Configured defaults seen: audit logs 365 days, general retention 730 days, AI config 90 days, backup cleanup 30 days, export availability seven days. Defaults are not proof of enforced production TTL. Confirm policy, actual environment, jobs, storage lifecycle and restore procedures. 
- Raw analytics schema allows IP, user agent, device, city, referrer, path, target, metadata and session identifiers; review all producers, redact where unnecessary, and establish TTL. Do not blindly delete transaction/audit evidence.
- Marketing email unsubscribe, suppression and separate consent still require end-to-end testing.

## Verification gate

Run OAuth, email registration, GoMine, analytics identity and consent, compliance deletion and regression tests; build web/backend and signed Android QA/release artifact as appropriate. Use only synthetic accounts and a disposable database for deletion and recovery testing. Compare fresh/accepted/rejected/revoked network traces, inspect merged Android permissions, and verify log and provider data minimization. Maintain current 18+ eligibility, existing design and product behavior. Do not merge or release until remaining mandatory privacy requirements are resolved and legal/operator review completed.
