# Multi-account switching — implementation checkpoint

Approved entry points: own profile username tap; bottom navigation Profile long press (normal tap remains unchanged); Settings add and manage accounts. Initial device limit: five. Shared UI and presentation contract are not connected to live authentication in this checkpoint.

## Existing architecture
- `frontend/src/context/AuthContext.tsx` owns one active access token, refresh token, user, refresh generation and cross-tab synchronization.
- `frontend/src/lib/platformStorage.ts` currently wraps browser localStorage, including in the shared web surface. Do not extend this to a second persistent plaintext refresh-token collection.
- `backend/src/security/sessionManager.ts` supports independent sessions and refresh rotation.
- The actual bottom navigation is in AppLayout; BottomNavigation is not the primary integration point.

## Next implementation
1. Introduce a server-authorized device account roster, with per-account session ownership, revocation, expiry and capacity enforced server-side. Design browser HttpOnly secure device credentials and Android secure storage or equivalent protected transport. Do not bypass password, OAuth, two-factor, age or moderation checks. Do not save passwords. Do not use device identifiers alone as credentials.
2. Implement a single-flight session transition. Suspend account-bound requests, finish or cancel pending uploads/calls, invalidate previous generations, disconnect sockets, unregister or safely retarget push, and purge or namespace every account-bound cache, draft and local preference. Prevent stale requests and cross-tab refresh races. A switch must validate the target identity before exposing its data. Failure must recover the prior account or fail closed. Keep only active-account credentials in the existing auth store until that architecture is migrated.
3. Wire AccountSwitcher and useAccountSwitchHold to own ProfileHeader, AppLayout Profile link and Settings management. Only expose entry points after the coordinator is complete. Other users' profiles must not open the switcher. Support explicit removal without deleting the account; active logout and logout-all must revoke the correct sessions.
4. Test isolation across chat, wallet, gifts, earnings, feeds, push, notifications, drafts, uploads, moderation, 2FA, refresh rotation, offline/expiry, cross-tab switches and Android lifecycle. Test normal tap, long press, scroll cancellation and keyboard access. No production release until these checks pass.

Inactive account notifications are deferred until recipient-safe push routing and notification privacy are verified. Existing auth and production behavior are intentionally unchanged.

## Backend checkpoint — 15 December 2026
Added Prisma roster/membership models and migration, a server-only coordinator, and policy tests. Device credentials are high-entropy opaque secrets with only hashes persisted; membership is bound to existing independently authenticated sessions, and deleting a session cascades membership removal. Enrollment requires proof of both the currently active and candidate sessions. Serializable transactions bound the roster and atomically change the active pointer with target token rotation. A switch cannot extend the original refresh deadline. Removal revokes only the linked session. Initial device roster lifetime is seven days; initial eligibility is active adult USER/CREATOR accounts only. Privileged roles require normal login until admin MFA review.

**Not yet wired:** HTTP transport, first-party HttpOnly cookie handling (including cross-site deployments and Android), route rate limiting and origin/CSRF checks, audit events, session refresh coordination across tabs, expired roster maintenance registration, client recovery if a switch response is lost, active-session revocation recovery, push/socket/draft isolation and all three UI entry points. No runtime routes are exposed. Add real PostgreSQL concurrency tests before enabling. Never use this draft as a production authentication feature.

## Interface preview checkpoint
- First-party HTTPS Next route proxies only four allowlisted operations and the roster GET. Browser credential is HttpOnly, Secure, SameSite=Strict, path-scoped; candidate token never enters the main auth provider. Both server runtimes require DEVICE_ACCOUNT_PREVIEW=true and UI requires NEXT_PUBLIC_DEVICE_ACCOUNT_PREVIEW=true. Default is off. Cross-origin requests are rejected; no automatic request retries.
- Own-profile handle, Profile long press and Settings entry are connected to one shared host, gated by adult ordinary/creator account eligibility. Add uses the existing password and 2FA flows; OAuth enrollment remains outstanding. Remove uses server session revocation.
- Switch endpoint deliberately returns ISOLATION_PENDING; no switch is committed or exposed as functional. Account-bound post draft keys in preview never read the legacy unowned draft store, which is retained unchanged; production flag-off draft behavior is unchanged.
- Outstanding blockers: active/inactive session enforcement, session refresh races, transport and lost-response recovery, expired roster cleanup, audit integration, stale candidate cleanup, notification recipient binding, full local storage inventory, wallet/chat state and native push/call/upload isolation. Browser HTTPS preview and physical Android verification are not complete. Do not enable production flags or merge as a complete feature.

## Isolation checkpoint
- Fixed CI-reported post draft argument error. Account-owned React subtree remounts on owner change, GET requests and pooled sockets are cancelled on clear/login owner change, and unrelated profile broadcasts cannot replace the current owner.
- Session parking is enforced in canonical HTTP authentication, refresh (including compare-and-swap), socket handshake and per-packet lifecycle. Enrollment parks candidate access immediately; internal switch transaction parks source and activates target atomically. Removed sessions are disconnected, and expired roster cleanup deletes parked sessions rather than restoring them.
- Switching remains explicitly disabled in UI and HTTP transport. Other session entry points, background mutation/upload cancellation, cross-tab auth transitions, push device ownership/queued alerts, recovery after ambiguous switch response, and physical Android testing still require verification. No production flags enabled. The existing failed CI run was not evidence of successful current-head verification.

## Push and cross-tab checkpoint
- Updated the isolated age-review PostgreSQL fixture to apply the actual roster and parking migrations. No assertions removed.
- Push delivery revalidates exact device owner/token/active status immediately before dispatch, binds new queued retries to the original recipient, and rejects a delivery ledger from another owner. Existing legacy retries continue to use the owner ledger; provider messages already in flight cannot be recalled.
- Preview cross-tab listeners re-read the complete session snapshot, only accept rotations for the same user and session, and invalidate requests/sockets and reload on owner changes or mixed credentials. Claims are used only for consistency, not authorization. Added unit tests. Android compile/release-signing CI now includes account-authentication changes.
- Preview logout clears all active and legacy credential keys synchronously. Invalid-token cleanup is scoped to the original push owner and token.
- Actual switching remains disabled. Native FCM token transfer/rotation and already-delivered notification suppression, server-confirmed recovery after a lost switch response, real two-account browser and Android tests are still required. No new release or production flags.
