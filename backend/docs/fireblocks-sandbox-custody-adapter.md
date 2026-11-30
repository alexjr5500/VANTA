# Fireblocks sandbox custody adapter — draft, no transaction creation

This is a separate operator/test adapter, not a production signer or a replacement for the VANTA HMAC settlement protocol. Do not import it into the checkout, treasury worker, payment routes or a public HTTP service. Existing release flags and deployment settings are untouched. No API user, key, wallet address or workspace is provisioned here.

## What can be tested

The adapter plans bounded native Ethereum Sepolia transfers between two distinct operator-configured vaults. Its sandbox URL is fixed and it refuses NODE_ENV=production and non-sandbox intents. Verify the exact sandbox asset and blockchain identifiers with Fireblocks; the adapter requires positive evidence of chain ID 11155111, native asset class, 18 decimals and both vault assets. Missing metadata fails closed; do not weaken validation to accommodate an unverified response.

Use a dedicated sandbox API user and protected RSA API authentication key outside the repository. The adapter signs exact request bodies using short-lived RS256 JWTs. Only metadata GET, transaction lookup GET and the non-mutating fee-estimate POST are permitted. There is no transaction-creation method or broadcast capability. The amount ceiling is 0.01 test ETH and estimate ceiling 0.001 test ETH; a caller may set a smaller fee limit in atomic units. These are conservative test defaults, not production economic limits. Reconcile by the deterministic invoice externalTxId; a provider response is not independent chain settlement proof. A missing record, mismatch or ambiguous response cannot trigger any retry or transfer.

Run mock regressions with no credentials or provider calls:
```sh
npm --prefix backend run test -- --runInBand src/__tests__/fireblocks-sandbox-custody.service.test.ts
```

## Blockers to transaction creation

- Sandbox workspace activation, provider account/asset schema validation, vault ownership and separately provisioned test-only credentials.
- Durable invoice/payload binding, replay and nonce journal, independent daily limits, provider-side destination restrictions and signing policy, gas reserves and independently verified all-in fee ceiling at signing. Fireblocks maxFee is gas price/fee-per-byte, not an all-in native fee ceiling. Fee estimation alone cannot authorize a transfer.
- Provider transaction creation and unknown-result handling with immutable externalTxId, authenticated VANTA PUT/GET protocol and durable recovery, webhook V2 verification if used, independent chain proof and ledger reconciliation. Keep sandbox records isolated from production.
- Test other available sandbox assets individually; no production asset IDs or addresses may be inferred from sandbox. No mainnet capability, deployment or activation is authorized.
- Verify production settings independently; this draft neither reads nor changes them. Keep live crypto and automatic treasury gates disabled.

References: https://fireblocks.readme.io/reference/estimatetransactionfee ; https://fireblocks.readme.io/reference/createtransaction ; https://fireblocks.readme.io/reference/create-transactions ; https://fireblocks.readme.io/reference/signing-a-request-jwt-structure .

## Phase 2: durable authenticated sandbox request journal

The transport-neutral recovery handler is isolated from the live VANTA protocol. It has no HTTP listener, checkout or worker wiring. Provision a dedicated non-production PostgreSQL server and database named `vanta_custody_sandbox`, run `backend/scripts/fireblocks-sandbox-journal.sql` once as the schema owner, and use a separate non-owner runtime role with SELECT/INSERT only (and schema/identity sequence usage). Never use the VANTA application database or pool. Back up the journal and maintain durable nonce retention; no automated pruning, reset or resubmission is implemented. Database name checking alone is not proof of server isolation.

Use a separate randomly generated HMAC secret (at least 32 bytes), protected outside Git, and a trusted private operator transport. The request envelope binds method, exact path, ISO timestamp, lowercase 32-hex nonce and raw UTF-8 body with HMAC-SHA256 over newline-delimited fields starting with `vanta-fireblocks-sandbox-request-v1`. Timestamp skew is limited to 60 seconds, and nonce consumption is durable before processing. PUT /sandbox/v1/requests/{invoiceId} records an immutable, bounded Sepolia intent and provider plan; it cannot submit or estimate. GET on the same path has an empty body and checks the existing record via read-only provider reconciliation. Responses sign the exact body and request nonce with domain `vanta-fireblocks-sandbox-response-v1`. Errors propagate without provider details being persisted. Use a fresh nonce for every request. Do not treat a signed provider observation as proof of chain settlement. No transaction is ever submitted and no wallet ledger changes.

The journal protects invoice uniqueness and payload/mapping binding. Provider errors produce an append-only unknown observation. The DB schema is not included in production Prisma migrations. These controls do not yet provide workspace provisioning, signing-time total fee enforcement, daily exposure limits, live VANTA protocol compatibility or webhook processing; all remain release blockers. Unit tests use mock transport and storage; PostgreSQL CI tests use a disposable database, concurrent conflicting requests and a restarted pool. CI fixtures are not a production privilege audit.
