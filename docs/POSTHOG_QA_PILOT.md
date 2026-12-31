# PostHog: Phase 2 QA-only pilot

VANTA's PostgreSQL analytics, Admin Analytics, GoMine attribution, Android adoption counters and payment records remain authoritative and unchanged. This optional mirror uses the [Capture API v1](https://posthog.com/docs/api/capture-v1) without shipping a new third-party SDK or browser script.

## Disabled by default
Only enable on an isolated QA backend with a separate PostHog project containing synthetic tester accounts. Do not configure these values on production. The test-account allowlist is mandatory; no anonymous visitors or non-allowlisted users can send events. No historical backfill.

- VANTA_POSTHOG_ENABLED=true (omit or set false to stop new sends)
- VANTA_POSTHOG_MODE=qa
- VANTA_POSTHOG_REGION=eu or us (match the QA project's region)
- VANTA_POSTHOG_PROJECT_TOKEN: QA project token (phc_), not a personal/read key
- VANTA_POSTHOG_HMAC_KEY: separate random 32-byte hex secret (64 hex characters)
- VANTA_POSTHOG_TEST_USER_IDS: comma-separated IDs for 1–20 synthetic QA users

Keep all configuration in the QA backend secret store. Never commit values. Use PostHog's free plan without paid overages and verify the project dashboard and usage allowance before enabling. A hard local ceiling of 1000 attempts per process lifetime and two concurrent sends is not a global cost cap (restarts and replicas reset it). No retry or persistent queue. A provider failure cannot fail the first-party tracking API or delay its response.

## Event contract
| First-party event | PostHog event | Allowed properties |
|---|---|---|
| page_view or page.visit on exact /, /home, /discover, /reels | vanta.page_view | platform (web/android), surface (home/discover/reels) |
| app_open or app.open | vanta.app_open | platform (web/android) |

Only authenticated REST tracking requests with both an explicit device analytics grant and current server-side analytics consent are mirrored. The backend rechecks account status and consent; raw IDs are replaced by a keyed, QA-scoped pseudonym. No client-provided identity, raw path, URLs, search terms, metadata, wallet, payment, message or call data is copied. Person profile processing and IP geolocation are disabled in capture. Pseudonymous data is not anonymous.

## QA acceptance
1. Run backend tests and build in CI.
2. Create isolated PostHog project and synthetic QA user; confirm provider billing limit and data handling.
3. Verify no provider activity with feature disabled, missing configuration, non-test account, anonymous session, denied/missing/revoked consent or invalid route.
4. Exercise consented exact public feed surfaces on web and Android WebView. Verify actual events in PostHog Live Events (HTTP 200 alone is insufficient), property keys and stable QA pseudonym, and no private data. Confirm backend response and existing analytics unchanged during provider outage.
5. Verify revocation blocks subsequent sends, reset the isolated QA project, confirm deletion of synthetic events, and disable pilot.
6. Before production user data: create explicit retention/erasure and export handling for PostHog, review consent disclosures, test opt-out/account switch races, establish provider-wide budget and shared rate controls, review actual event producers, instrument allowlisted product actions, and complete device tests. This QA code does not authorize production data capture, replay, error tracking, feature flags, MCP, or deployment.
