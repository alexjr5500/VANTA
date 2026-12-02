# Privacy enforcement release gate — 2026-12-02

Status: implementation in draft PR #378; not approved for launch. No production deletion, provider sends, permission changes or environment modifications performed.

## Implemented in source

- Optional analytics and marketing event routes read both granted/denied records and NOT_SET markers; reset or denial is fail-closed. Privacy Center synchronizes account/device preferences and discards pending stale login choices.
- Vercel Web Analytics and Speed Insights use dispatch-time beforeSend guards, strip URL query/fragment and reject sensitive routes. GoMine remains sandboxed on signed-out /download only and now requires both analytics and marketing consent. These are source controls, not verified packet captures. Vendor references: https://vercel.com/docs/analytics/package and https://vercel.com/docs/speed-insights/package.
- Deletion scheduler: every 15 minutes when explicitly enabled, coordinated by writable-primary advisory lock; bounded 10 scheduled plus 10 expired deactivated accounts per sweep, sequential transactions and conditional state claim before erasure. Recovery uses conditional status/token/deadline update. Existing grace/recovery behavior retained.
- Retention scheduler: hourly, bounded 500 expired events from a narrow optional-event allowlist; uses configured DATA_RETENTION_DAYS (default 730). Optional expired export cleanup (50 per sweep) requires verified shared storage. Existing seven-day export expiry is enforced at download. Financial, security, moderation and consent records are excluded from this automatic purge.
- Android: remove startup notification prompt; existing enable action requests OS permission, then requests FCM token only if OS notifications are allowed. FCM auto-init default disabled in manifest; previously authorized devices retain push behavior. Firebase Analytics collection disabled in manifest. No camera, microphone, media or location permission removed.
- Promotional email: separate marketingEmail consent, default not_set; signed, purpose-bound, email-bound unsubscribe link with explicit POST confirmation and no authentication required. Token carried in URL fragment. Internal promotional email delivery boundary checks current grant and appends an unsubscribe link. Transactional messages unaffected. No campaign UI, scheduled sending, or production marketing activated.

## Activation gates (do not set production flags until accepted)

- VANTA_PRIVACY_DELETION_ENABLED=true and VANTA_PRIVACY_RETENTION_ENABLED=true are separate opt-in flags; both require VANTA_DISTRIBUTED_MAINTENANCE_ENABLED=true and a direct writable primary database connection. Validate with synthetic isolated database, including racing recovery, replicas, oldest failed rows, bounded retries and existing legacy statuses.
- VANTA_PRIVACY_EXPORT_SHARED_STORAGE=true requires a verified shared archive filesystem and backup policy. Never infer physical erasure from a missing file on an ephemeral replica.
- VANTA_MARKETING_EMAIL_ENABLED=true requires approved sender identity/address, provider suppression configuration, a strong separate VANTA_MARKETING_UNSUBSCRIBE_SECRET, consent/opt-out verification and approved promotion template. Keep off until acceptance.

## Blocking verification still required

1. Full CI including new retention, marketing, revocation tests and deletion regressions. Verify current build and staging API+web together.
2. Account deletion: physical media retry remains incomplete; existing media deletion method can mark metadata deleted despite derivative cleanup failures. Verify evidence holds, shared media, old soft-deleted accounts, recovery race with rescheduling, external subscriptions, export archives and backups before enabling. Assess expired temporary deactivations under the approved policy before running sweep against existing accounts.
3. Retention: approve per-category TTL and legal holds; audit log chain, KYC, AI interactions, messages, provider copies, exports, storage and backup lifecycle are not comprehensively enforced by this initial worker. Ensure no backup restores erased users without suppression. 
4. Android signed release manifest and physical-device permission matrix (fresh install, denial, enable, revoke, Android 13+, existing token, login/logout, background/locked-screen incoming calls). Verify Firebase initialization and token network requests, including OS versions with pre-granted notifications.
5. Actual browser/mobile network traces with synthetic users: fresh, accept, reject, revoke, unset, cross-tab, logout/account swap and sensitive routes. Verify no Vercel/GoMine requests after withdrawal, no identifiers in payload, /download isolation, and actual GoMine visit recognition. Verify Firebase, LiveKit, Cloudinary, SendGrid, authentication, payment and any other deployed provider destination/purpose/retention/contract. SDK documents do not prove production behavior. No production network capture or DPA verification was performed.
6. Marketing: test actual delivery and link through authorized staging mailbox, duplicate/invalid/expired tokens, email changes, consent revocation just before dispatch, provider suppression and absence of promo messages for denied/unset users. No external message sent during this implementation.
7. Review legal operator identity, statutory retention, cross-border transfers, Play Data safety and privacy notice against actual release.

No UI redesign or product feature expansion. No production rollout or APK release until mandatory checks pass.
