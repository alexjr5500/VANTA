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

### Verified disposable provider finding
Run 47554878306 observed real publisher disconnection, rejected publish permissions for new read-only grants, and accepted a cached privileged token on LiveKit v1.9.11. Replay was then evicted. The SDK supports an explicit revocation cutoff; use it for strict removals and request Cloud revocation even for disconnected identities. This does not make a self-hosted provider support revocation. Production credentials are redacted and the provider type is unverified; legacy six-hour tokens from before rollout and the provider's revocation lifetime also require a deployment-specific transition plan. Do not replace the streaming infrastructure without authorization.

### Additional path review
RTC ICE configuration requires canonical authentication and is not allowlisted. Gift, analytics and V AI Live socket namespaces use canonical socket authentication; V AI Live disconnect closes the provider session. Auth recovery and payment provider webhooks are intentionally separate from social participation. In-flight reward and P2P call races and full route-by-route write-side effects remain acceptance items; do not classify the audit as complete.

### Final review follow-up
- Isolated browser evidence for 20746cc: mobile 393px no horizontal overflow; labeled controls, 48px submit, duplicate submission blocked, pending state and restoration navigation pass. Desktop screenshot reviewed.
- All three CI workflows at 20746cc succeeded (1,150 targeted backend tests). This does not override the disposable provider replay finding.
- Durable queue handlers are push delivery, media derivatives and temporary cleanup; extraction worker is bounded parsing, not a social action. Delegated access checks both accounts' ACTIVE status. Pre-existing maintenance and settlement obligations remain separate.
- Recheck ACTIVE status at guest/host token issuance and immediately after signing, including the direct guest-token endpoint. Creator milestone award and wallet credit now share a transaction that locks the account row to serialize against suspension.
- Railway connector exposes only names of LIVEKIT_HOST and NEXT_PUBLIC_LIVEKIT_URL; no values are accessible. A production operator must classify the hostname or run an isolated provider probe. Cloud revocation has a ten-minute retention window; legacy six-hour grants require a controlled cutover, not a claim that shorter new TTLs invalidate old tokens. Self-hosted replay needs a non-bypassable admission boundary. Do not merge while provider-specific acceptance remains unverified.
