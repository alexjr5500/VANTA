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

## Verified evidence and remaining operator decisions — 2026-12-03

- Commit `775871c`: all 13 CI jobs passed, 1,077 backend regression tests passed, the three real PostgreSQL/filesystem privacy integration cases passed, Vercel preview READY, Android native compile and history scan passed. Evidence: https://github.com/alexjr5500/VANTA/actions/runs/47059344453 and https://vercel.com/vanta-73db/vanta/6Wuupk9csjCtYve98PTnkPhvwLiM.
- The Cloudinary contract checks are mocked, not live. Local filesystem success is not Cloudinary success. Later changes add a guarded opt-in live test and packaged Android permission check; require fresh passing CI on the resulting commit.
- Existing Railway staging media acceptance has Cloudinary variable names but its cloud identity has not been verified as distinct from production. Do not reuse or export its credentials without establishing isolation. Do not alter the staging service or run erasure against a real user object.

### Live cloud acceptance (manual, approved QA account only)

Configure the GitHub environment `privacy-cloud-qa` with required reviewers and restrict deployment branches to the reviewed privacy branch. Set environment variables `VANTA_PRIVACY_QA_ISOLATED=true` and `VANTA_PRIVACY_QA_CLOUD_NAME` to the dedicated non-production cloud name. Add environment secrets `PRIVACY_QA_CLOUDINARY_CLOUD_NAME`, `PRIVACY_QA_CLOUDINARY_API_KEY`, `PRIVACY_QA_CLOUDINARY_API_SECRET` from that cloud, not production. Never paste values into chat or logs. Dispatch the existing VANTA pull request checks workflow on `fix/prelaunch-compliance-phase-1` with `run_privacy_cloud_qa=true`; approve the reviewed commit before releasing the environment. GitHub Actions manual dispatch is not available through the current connector. Test creates two fresh random synthetic image IDs, checks actual origin absence and idempotent retry, verifies authenticated copy refusal, and cleans up only its own fixtures. CDN invalidation is requested but global cache propagation, provider backups and video/HLS derivatives require separate acceptance.

### Retention register / decisions before activation

| Category | Current policy / enforced scope | Outstanding gate |
| --- | --- | --- |
| Optional raw analytics | Configured 730 days by default, bounded eligible events; disposable DB tested | Review exact event inventory and provider copies |
| Password resets and login challenges | Stored expiry, bounded sweep; disposable DB tested | Deploy only after release |
| Account images | Explicit completed deletion and unshared/unheld ordinary images, storage confirmation; local storage tested | Live QA cloud, alias inventory, backups and derivative coverage |
| Export archives | Existing 7-day download validity; physical sweep requires verified shared mount | Shared storage, actual archive deletion and retry behavior |
| AI records | AI config declares 90 days; account erasure removes AI records | Distinguish temporary interaction logs from saved content/reports and moderation or fraud evidence; approve per-category policy |
| Security audit | Existing 365-day configuration, hash chain | Approved archival/checkpoint procedure before purge |
| KYC, finance, subscriptions | No general TTL enabled | Legal/statutory schedule, provider retention and holds; no blanket purge |
| Backups | Existing backup lifecycle separate from privacy worker | Verify actual expiry, restoration erasure suppression and signing/restore evidence |
| Messages and other media | Existing separate expiry mechanisms | Rights of other participants, evidence holds, videos/HLS/legacy objects |

Critical: the account scrub now checks known moderation, copyright, child-safety, reporting and verification holds before deletion, defers held accounts and rotates them in the bounded queue. This conservative source guard is not a complete legal-hold policy: concurrent evidence creation, all polymorphic targets, hold release and lawful retention periods require independent verification. Do not enable deletion until holds and queue fairness are accepted; do not assume that temporarily deactivated accounts are approved for erasure.

### Android physical acceptance (signed internal release only; not public APK)

Use synthetic accounts and devices running Android 12 or earlier, 13, and 14+. Capture the tested commit and APK SHA-256. Check fresh installation (no unsolicited notification permission prompt on 13+), explicit enable, denial, revocation from system settings, restart, login/logout/account switching, camera/microphone/media/location only when requested, selected-photo access, foreground/background/locked-screen calls, and provider token network behavior. The packaged release manifest check is not device acceptance. Do not distribute the CI-disposable signed artifact or publish an APK before approval.

### Activation status

All privacy workers and promotional sending stay disabled until these gates are accepted. No production data deletion or production environment change is authorized by a successful unit/CI test alone. Phase 3 remains blocked.

## Verified live provider evidence — 2026-12-04

With operator approval to avoid a new Cloudinary subscription, a pinned one-time Railway staging runner used existing credential references and synthetic-only images, random IDs, collision checks, ownership tags and no database connectivity. Commit `94ecbe8`, deployment `cc572965-7072-4471-96a5-7e1a6532a6a0`: runtime logs at 02:14:16 UTC confirm 2/2 tests passed (public origin erasure and retry; authenticated media refusal), including successful afterAll fixture cleanup; VM stopped. This supersedes the isolated-account-only requirement for this specific acceptance run. No real user assets tested. CDN global propagation, provider backups and other media types remain separate gates. Evidence: https://railway.com/project/7e1dc607-2d36-4b63-a833-0f7dd88210be/service/a09ebdf1-27c7-4fbf-983e-9d2216599292?id=cc572965-7072-4471-96a5-7e1a6532a6a0&environmentId=5f4aefe1-9ca5-47bd-aba5-4b627d0738ee.

## Step 3 — Export retention implementation

The export generator and sweeper now share `VANTA_PRIVACY_EXPORT_STORAGE_DIR` (default previous archive directory). Use a verified persistent canonical private mount before setting `VANTA_PRIVACY_EXPORT_SHARED_STORAGE=true`. In shared mode never create a missing directory automatically. ZIP generation uses exclusive creation, 0600 permissions and random filenames; download requires completed status and a present unexpired deadline. The expiry sweep preserves duplicate references, rotates unsafe/failed candidates, and removes only validated archive paths. New disposable database/filesystem tests cover actual unlink, absent files, current/aliased archives, invalid paths and access checks. Fresh CI and actual deployment storage topology are required before activation. The archive generator dependency is now declared. AI data, identity records, videos and backup restore suppression remain outstanding. All production flags stay disabled.

## Step 3 — AI and restricted retention controls (2026-12-05)

- Commit `9d77f9e`: all 13 standard CI jobs passed, five real PostgreSQL/filesystem tests passed including expired/current/aliased export archives and unauthorized downloads; Vercel READY. Evidence: https://github.com/alexjr5500/VANTA/actions/runs/47479601859.
- The existing AI configuration specifies 90 days. Only regenerable `AIAnalytics` records of report type `AUDIENCE` are now expiry-filtered when read and eligible for bounded, hold-aware cleanup with separate default-off `VANTA_PRIVACY_AI_CACHE_RETENTION_ENABLED=true` (requires the existing retention worker gate). Saved AI content, other report types, sessions, conversations, memory, and fraud/moderation evidence are not automatically purged. New DB tests verify these limits; concurrent evidence creation still requires acceptance. Reconcile V-Ai features added to main since the privacy branch was created before release.
- `reviewRestrictedRetention` returns counts only for verification uploads, property verifications with explicit expired deadlines, and video uploads linked to explicitly completed account deletions, including derivative-bearing media. These are **review inventory, not deletion candidates**. No physical identity or video deletion is authorized. Approve identity/legal retention and hold release; verify storage aliases, message/listing references, media jobs, Cloudinary origin and managed HLS derivatives before extending destructive workers.
- Backup retention review continues to protect all remote sets absent independent evidence. `assessPrivacyRestoreRelease` is a tested pure, fail-closed policy helper requiring independently verified post-snapshot account deletion replay, media suppression and consent replay before restored data can be exposed. It is not an erasure journal, nor is it wired into an actual production restore/promotion pipeline. Build and rehearse a durable off-snapshot privacy replay mechanism before authorizing recovery publication. Do not alter current R2 retention/lifecycle, signer or recovery controls.
- Fresh CI on the new changes is required. No production flags or retention periods for sensitive identity records, videos, backups, or saved AI conversations were changed. Step 3 remains incomplete.

## Step 3 — Additional acceptance and restore verification (2026-12-05)

- The synthetic video-only runner is pinned to `871190c` in the previously approved Railway acceptance service, deployment `8b3aaa13-4af6-48c6-ab80-403df45ed24a`. It creates a two-second FFmpeg fixture with a random public ID and unique ownership tag, refuses collisions with protected assets, generates a managed HLS playlist through the existing media-job code, verifies origin absence after destruction and checks the known playlist at one delivery edge. Cleanup is limited to its own tagged asset. Successful deployment is not test success: require the actual test result and clean shutdown. A single playlist check does not prove every segment, worldwide CDN edge or provider backup is erased.
- Homes verification now rejects erased/quarantined proofs and displays an existing elapsed verification deadline as expired on the owner's verification read. It preserves evidence; no new legal TTL or public listing badge synchronization is implied.
- `verifyRestoredPrivacyState` compares bounded expected post-snapshot account, media and denied/unset consent records to a restored database transaction and reports aggregate mismatches. It deliberately never authorizes publication, and does not prove off-snapshot journal authenticity, completeness, physical media suppression or execute replay. Added synthetic PostgreSQL tests for stale versus reconciled rows and verification evidence protection.
- Production recovery still requires an independently authenticated durable off-snapshot journal and actual replay/promotion integration. Do not activate privacy workers or purge identity documents/videos/backups on the strength of these changes alone.

## Extended derivative and journal acceptance — 2026-12-05

- Railway deployment `be78cbac-605b-4fc2-a9e3-65864c20cb25`, pinned commit `324cb1f`: actual deploy logs confirm the synthetic-only fixture's five observed URLs (original video, generated thumbnail, two HLS playlists and one segment) were available before removal and absent afterward at the tested delivery edge; origin absence and retry succeeded, 1/1 test passed and VM stopped. Exact provider account and random fixture ID guard every URL; no customer media involved. This is not worldwide CDN propagation, provider backup erasure, exhaustive legacy derivative coverage or approval to activate a destructive video worker.
- Added `verifyPrivacyReplayBatch` and `matchesPrivacyReplayCheckpoint`. They validate bounded Ed25519-signed journal batches against an independently pinned public key and source/snapshot/sequence/previous digest, reject altered bytes, wrong signers and gaps, and require matching an independently authenticated final checkpoint. CI now includes dedicated regression tests. This is authentication/continuity validation only; the independent journal writer, durable storage, trusted checkpoint provisioning, actual replay and recovery-promotion integration remain outstanding. No production backup changes.
- Identity evidence remains protected. No automatic identity-document deletion deadline has been approved; the verification file inventory and erased/quarantined proof rejection remain in place. Require a documented operator-approved category-specific policy, lawful retention/hold-release decisions, and provider erasure verification before implementing destructive identity cleanup.
- Latest prior CI was still queued and Vercel returned build-rate-limit failure. Do not infer release readiness from passing isolated provider tests.

## CI verification and isolated consent replay — 2026-12-05

- Commit `bd0ca7a`: 13 standard CI jobs, nine PostgreSQL/filesystem integration tests, 1,051 backend regression tests and three additional backend integration tests passed. Signed journal regressions passed. Evidence: https://github.com/alexjr5500/VANTA/actions/runs/47481730080. Vercel build-rate limit still blocks preview acceptance.
- Account erasure now defers accounts with verification uploads even if no verification request exists, including legacy record bindings. Disposable PostgreSQL queue test covers this hold. No automatic hold release or identity TTL is implied.
- `rehearsePrivacyConsentReplay` is explicitly restricted to the disposable loopback CI database. It authenticates a bounded complete signed chain before writing, replays latest restrictive consent atomically, converts historical grants to NOT_SET rather than re-enabling optional processing, refuses conflicts and account/media events, and is idempotent. It cannot authorize publication. Fresh CI must confirm the new rehearsal and hold regression.
- Independent durable off-snapshot journal capture, trusted checkpoint provisioning, full account/media replay, actual recovery pipeline integration, identity TTL approval, and the production video deletion worker remain outstanding. No production workers or data changed.

## Independent journal storage — 2026-12-05

- CI for `5710776`: 12/13 standard jobs passed; consent replay passed in real PostgreSQL, but the inventory test failed because an earlier test now intentionally preserves an additional orphaned identity upload. Corrected the test to compare per-case baseline increments instead of weakening the hold. Fresh acceptance required. Evidence: https://github.com/alexjr5500/VANTA/actions/runs/47483494218.
- Added a durable control-filesystem adapter for already authenticated signed privacy replay batches. It requires a canonical owner-only 0700 directory, a separately provisioned 256-bit encryption key, pinned signer and independent checkpoints. AES-256-GCM binds ciphertext to the source/snapshot/prior digest; files are 0600, fsynced, atomically linked without overwrite and reverified on read. Identical retries are accepted; conflicting batches, tampered ciphertext, wrong keys and symlink destinations are rejected. Dedicated filesystem tests are included in backend CI.
- The adapter is not yet deployed and does not capture events, establish journal completeness, provision independent storage, or execute account/media erasure. Use a dedicated control directory outside restored database/media snapshots, never reuse the existing backup attempt journal or signing/encryption keys. Durable writer/capture, independent checkpoint authority, backup/restore rehearsal and actual production recovery integration remain required. No production volumes, backup credentials, schedules or privacy worker settings changed.
