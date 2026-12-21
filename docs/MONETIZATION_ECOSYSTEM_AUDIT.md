# VANTA monetization ecosystem — baseline and implementation sequence

Audit date: 2026-12-21. Source baseline: main d806de53a992b3be0909b7be791f289a25179732. This is a repository audit, not production or financial assurance. No real orders, payments, payouts, production data, migrations, or credentials were accessed. "Implemented" describes source paths, not successful live settlement.

## Inventory

| Area | Evidence | Status and gap |
|---|---|---|
| Coin purchases | backend/src/routes/monetization.routes.ts; backend/src/services/wallet.service.ts; backend/docs/finance-provider-roadmap.md | Legacy purchase/complete routes return maintenance. Wallet and shop rails have provider-controlled paths; card checkout is sandbox only per roadmap. No verified live card or Play Billing acceptance. |
| Gifts | backend/src/services/gift.service.ts; docs/gifts-release-readiness.md | Catalog and authenticated gift transactions, request IDs, sender debits, receiver credits and live attribution exist. Funding provenance and downstream disputed-payment exposure are unresolved. |
| Earnings | backend/src/services/monetization.service.ts; frontend/src/app/creator/earnings/page.tsx | Ledger reporting, wallet summary and recent activity exist. Draft #419 corrects earnings arithmetic and addresses an unbacked milestone credit. Recorded balances are not proof of cash backing. |
| Withdrawals | backend/src/services/wallet.service.ts; docs/WITHDRAWAL_RECOVERY_RUNBOOK.md | Request, reserve, settle, reject, cancel, recover and reconcile services exist; inspected user request takes a crypto wallet address. No production non-crypto payout path established. |
| Fan subscriptions | backend/src/routes/monetization.routes.ts; schema CreatorSubscription and SubscriptionTier | Read/cancellation and service/model groundwork exist but new subscription route returns maintenance. Studio Subscriptions is personal verification membership, not fan membership management. Recurring billing, subscriber entitlements and disputes need end-to-end acceptance. |
| Premium and verification | monetization.routes.ts; backend/docs/shop-coin-badge-release-gate.md; frontend/src/app/creator/subscriptions/page.tsx | Premium plans/status exist but legacy premium purchase is maintenance; separate verification plan and shop infrastructure exists. Coin-funded badge test path is explicitly isolated, not live approval. |
| Rewards | frontend/src/app/creator/rewards/page.tsx; schema FollowerRewardCampaign/FollowerRewardClaim | Funded follower campaign UI and controls exist. Review cash-vs-coin provenance; milestones must not create unbacked USD credits. |
| Paid content | reviewed monetization routes and Creator Studio pages | No complete paid-content purchase/entitlement lifecycle established by this audit. Define policy before implementation. |
| Amplifier | frontend/src/app/creator/amplifier/page.tsx | Organic content sharing and analytics links only; paid boosting not established. |
| Ads | backend/prisma/schema.prisma (AdCampaign, AdImpression, AdClick, AdRevenue) | Schema groundwork found. No ad product, billing or live delivery verified; do not create or activate ads under this increment. |
| Admin / accounting | wallet.service.ts; docs/WALLET_SECURITY_READINESS.md; docs/MONETIZATION_SOCIAL_LAUNCH.md | Ledger, freeze, reversal, recovery and reconciliation primitives plus global pause exist. Verify actual admin permissions, all revenue streams, reporting and production configuration separately. |

## Priority safety dependency: draft PR #419

PR #419 remains open and draft. Head 8aa6b3357ba08ddb5ff89e326091ee768f6a05b3 completed the PR checks workflow and full-history secret scan successfully as observed during this audit. Its funding reference model is not runtime-wired. Production aggregate inventory, approved source classification/allocation rules, historical liability remediation, and persistence/real-database tests are still required. Never infer settlement or backing from a completed order or existing balance.

Main's milestone service can still directly increment USD earnings using coin-denominated rewards if admissions are allowed. The draft explicitly blocks that path pending a funded award policy; prioritize its review and integration. Do not activate monetization globally while this or the provenance/dispute issues remain unresolved. The exact live pause setting was not inspected.

## Implementation order

1. Read-only experience: truthful balances, explicit unverified/paused state, distinct coin and USD earnings, verification separate from fan subscriptions, links to existing wallet/recovery surfaces. This increment does not change endpoints, balances, prices or payout policy.
2. Financial foundation: reconcile #419 against current main; verify pause across deployed replicas; aggregate historic source inventory in an authorized environment; agree funded/recycled/promotional/unknown source treatment, dispute/finality and historical liabilities; persist immutable source lots and movements transactionally; test races, rollback, circular transfers and payout holds. Preserve legitimate refunds, existing history and obligations.
3. Payment rails: isolated approved Paystack lifecycle, native Play Billing and server verification; immutable provider reference/amount/currency, idempotency, recovery, revocation/refunds/disputes. Maintain independent rail switches.
4. Payout rails: preserve crypto recovery; design independently approved bank payout capability with candidate providers, corridor eligibility, beneficiary verification, quoted net amount and fees, reserve/release/settle and uncertain-state recovery. Do not promise worldwide coverage.
5. Creator features: eligible gifts and earnings, funded rewards, fan subscriptions and recurring entitlement, then paid content; distinguish actual net earnings from gross spend. Operator must approve eligibility, pricing and revenue split before changing them.
6. Platform revenue: verification and premium plans, paid Amplifier only if separately approved; ads remain out of scope until explicitly requested.
7. Admin and release: accurate gross/net/liability reporting, reconciliation dashboards, role/audit review, consumer disclosures and compliance gates, sandbox acceptance, fresh CI, mobile and physical Android verification, operator release approval. Activate only independently supported paths; no automatic rail fallback.

## Acceptance for the first increment

- Failed or missing wallet data never becomes zero or legacy analytics fallback; genuine zero remains zero.
- Total coins, spendable coins, lifetime credited earnings and recorded earnings balance are distinct.
- Pause/unknown/frozen states never imply unrestricted tools; badge status does not authorize payments.
- Read-only navigation remains possible while paused; no mutation endpoints or checkout behavior changed.
- Unit tests cover malformed API data, zero, missing source, fractional counts and status precedence. Run full frontend tests/build and verify authenticated mobile visuals before release.
