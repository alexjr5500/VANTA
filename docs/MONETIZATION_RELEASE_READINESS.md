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
