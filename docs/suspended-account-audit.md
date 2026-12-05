# Suspended-account read-only audit (PR 410)

## Implemented checks
- Explicit read allowlist, with normal resource authorization and age restrictions. No blanket GET allowance; no host/guest RTC or wallet payment credential issuance.
- Existing settings and wallets are read without provisioning missing records. Group/channel message reads use existing conversations only. Signed message attachments retain current membership and retention checks.
- Viewer-only LiveKit grant for suspended users: hidden, subscribe-only, no data publishing, short token validity; skip Socket.IO viewer joins.
- Session rotation remains available but does not advance suspended session activity. Client revalidation and major realtime provider effects respond to status changes.
- New follower reward and creator milestone eligibility checks; previously earned balances remain intact.
- Shared appeal form uses native submit, duplicate-request lock, existing category/status semantics and theme tokens.

## Worker review
- Birthday/anniversary milestone scheduler already selects ACTIVE users. Follower reward expiry refunds unused reservations and should continue regardless of suspension.
- Status/chat media expiry, V AI retention, verification expiry and media backups are maintenance/compliance operations, not engagement; do not disable them for suspended accounts.
- Treasury settlement and already committed financial obligations require separate reconciliation; do not confiscate or silently drop pre-existing obligations.

## Not yet verified / release blockers
- Complete worker and alternative-auth route inventory, all reward/earning paths and in-flight mutation races.
- LiveKit existing host/guest grants and participant eviction on moderation, cross-replica socket/presence behavior and viewer-count accounting.
- API and physical-device integration tests, including active -> suspended -> restored without relogin, pending appeal and timed expiry, private media, settings/wallet absent rows and accessible dark/light UI.
- CI has not been observed for this revision. Do not treat this source review as executed integration verification.

## Provider acceptance follow-up
The self-hosted LiveKit test now probes real publisher eviction, cached privileged-token replay and fresh subscribe-only credentials. A successful eviction is not proof of revocation: self-hosted LiveKit can accept an unexpired old token. Strict replay prevention requires provider support or an authenticated signaling admission boundary that cannot be bypassed. The probe records that distinction. Production provider capabilities and authenticated visual acceptance remain release gates.
