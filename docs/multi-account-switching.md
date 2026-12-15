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
