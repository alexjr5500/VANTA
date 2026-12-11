# Monetization release readiness

Development may continue while production new admissions remain paused. This plan is not an approval to transact. Keep VANTA_MONETIZATION_PAUSED=true on production backend replicas; preserve legitimate settlement, refunds, claims and history. Never copy live keys or production user data to test environments.

## Existing baseline

- Social launch pause and recovery: #407, docs/MONETIZATION_SOCIAL_LAUNCH.md.
- Accounting reconciliation: #185; legacy unsafe mutations disabled in #181.
- Sandbox provider lifecycle: #326; backend/docs/finance-provider-roadmap.md describes provider boundaries. Treat older documents as historical when code differs.
- Android hosted app: native Play Billing integration and signed-build acceptance are not yet evidenced.

## Ordered release gates (all unverified until evidence is recorded)

- [ ] Inventory existing outstanding purchases, chargebacks/refunds, withdrawals, rewards and externally payable links; reconcile legitimate obligations without reopening admission. Record aggregates, not user identifiers or credentials.
- [ ] Verify deployed pause on every backend replica, fresh HTTP and socket admission rejection, recovery/history availability, social operation and Android presentation.
- [ ] Finish ledger invariants: purchased and promotional coins versus withdrawable earnings, integer monetary amounts, server-authoritative pricing, idempotency, concurrent debits, immutable audit, reconciliation and no duplicate credits.
- [ ] Finish isolated card lifecycle: existing Paystack sandbox checkout and recurring flow; signed provider notifications, authoritative amount/currency/reference verification, retry, duplicate/out-of-order events, cancellation, refund and dispute reconciliation. No live merchant activation before written approval.
- [ ] Finish Play Billing: approved product mapping, native Android purchase flow, server-side purchase verification, unique purchase tokens, acknowledgement/consumption, refunds/revocations and reconnect/recovery. Verify current Play policies before release.
- [ ] Finish bank payout lifecycle: candidate Wise integration subject to onboarding/corridors; verified creator-owned beneficiary, quote and fee confirmation, reserve earnings atomically, idempotent transfer, uncertain-state recovery, reconciliation, failure and reservation release. Sandbox only until approved.
- [ ] Review crypto rail separately: existing limits, verified settlement, wrong amount/network, replay, refunds and compliance; no automatic provider fallback.
- [ ] Verify premium and creator subscriptions, gift earnings, eligibility and reward funding; prevent circular gifting, chargeback-funded withdrawal and promotional balance abuse.
- [ ] Review age/identity eligibility, privacy, sanctions/fraud monitoring, applicable legal obligations, tax and provider approval by jurisdiction, customer disclosures, refunds and incident response. No assumed global coverage.
- [ ] Verify Admin Finance permissions, auditability, manual recovery and accounting reports; conduct staged release, rollback and emergency halt drills.
- [ ] Obtain explicit operator approval for supported rails and eligible regions; verify fresh CI, isolated end-to-end evidence, physical Android and deployment versions. Activate only supported paths with provider-specific controls; if a rail cannot remain independently disabled, do not reopen the global gate.

## Activation evidence

For each gate record revision, environment, test date, evidence link, reviewer, outcome and outstanding restrictions. Do not mark a gate passed solely on the existence of code. The global switch is an admission control, not a provider readiness signal. No monetization prices, revenue shares, eligibility thresholds or new fees are approved by this plan. Advertising is outside this increment.

## Phase 2 funding and database acceptance (2026-12-09)

Previous revision 3d73b1552d5a24da80653d80473afcf4cbfd0e33 passed all 12 PR workflow jobs (run 48251838907) and secret scan (48251838749). The new withdrawal service integration suite runs real Prisma against the disposable loopback CI database vanta_live_ci, with synthetic users and balances only. It exercises concurrent requests, concurrent cancellation, payout reservation versus cancellation, duplicate ledger rollback and reconciled USD balances. External payout verification and notifications are mocked; no provider is called. New CI evidence is required.

Funding blockers found in code review:
- Milestone amounts are defined as coins but the previous award path credited the numeric amount directly to USD earningsBalance, without an auditable matching WalletTransaction. New milestone awards now fail closed even when the global admission switch is open. Preserve historical award records and balances; review evidence and liabilities independently before proposing remediation. Do not silently change units or regrant rewards.
- Gift sending checks spendable coin quantity and disallows direct self-gifting, but does not prove the funding source or prevent multi-account circular gifting. Welcome and premium promotional grants use the same spendable balance. The existing 70% spendable coin return plus cash credit rule cannot establish bounded cash liability when coins are recirculated. No economic guarantee follows from purchase no-bonus tests.
- Subscription payments likewise debit the aggregate coin balance. Purchase refunds currently rely on an available coin debit and do not automatically reverse downstream creator earnings or recover cash already withdrawn. Provider chargeback lifecycle is not production-ready.
- Require a funded eligibility model before reopening monetization: classify settled purchase-backed, promotional and recycled coins; define approved funding/settlement and allocation rules, track spend lineage through transfers/gifts/subscriptions and refund/dispute events, enforce nonnegative reserved/withdrawable earnings, and reconcile the liability to independently verified funds. Review the approved existing gift split, reward budget and payout release policy with the operator; do not change them implicitly. Test multi-account recycling, promo-only spend, mixed-source spend, pending/reversed purchase funding, refund after downstream spend, concurrent earnings/payout, and rollback with real database state.
- Existing balances are not proof of funding eligibility. Historical evidence review and legacy migration strategy remain outstanding. Keep production admissions paused; no Paystack phase or production activation approval is implied.

Phase 2 cannot be marked complete until the latest CI succeeds and the funding model and historical eligibility review pass. No real payout or production mutation was performed.


## Phase 2 — proposed funded gift allocation (not activated)

Head c18d88273c212efa4e3dd00eecbb9a2626494bf5 passed all 12 CI jobs (48255293566), including the read-only inventory and isolated PostgreSQL withdrawal concurrency/rollback, and secret scan 48255293588. The inventory has not been run on production.

The isolated reference model in backend/src/services/funding-allocation.model.ts consumes explicitly identified source lots, separates settled purchase-backed coins from promotional, recycled and unknown historical coins, conserves independently verified net USD cents, rejects disputed lots, and uses the existing gift and creator earnings formulas without copying cash backing to recycled gift coins. If the existing cash formula exceeds the consumed backing it rejects rather than silently reducing an earning. This is a conservative policy proposal, not approved live behavior. A source lot must not be minted merely because an order is marked completed; provider net settlement, unique external reference, refunds/disputes and treasury reserve evidence are necessary. Existing coins and recorded earnings are unchanged. Unallocated consumed backing is not automatically releasable cash or proof of surplus.

The model is pure and is not connected to any handler, ledger, payout or migration. Its outputs are NOT authorization to transact. A subsequent implementation requires operator agreement on mixed-source allocation order, recycled coin treatment, explicit promotional reward budget, provider fees and dispute/finality policy. Design persistent uniquely identified source lots and immutable movements; lock and debit each allocation with the gift, coin ledger and USD earning records in one database transaction with idempotent event keys. Transfers must preserve lineage and retire fees without duplicating backing; subscriptions and follower rewards must be audited separately. Refunds/disputes must fence source descendants and unsettled earnings, reconcile reserved/pending/paid withdrawals, and record any cash shortfall for operator review. Never automatically seize legacy funds or regrant rewards. Require synthetic PostgreSQL concurrency, rollback, chargeback and end-to-end reconciliation evidence plus a historical aggregate inventory and operator-approved legacy handling before activation.
