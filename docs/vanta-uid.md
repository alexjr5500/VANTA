# Public VANTA UID

Each non-deleted VANTA account has a randomly assigned 12-digit UID, separate from the existing authentication, profile and financial identifiers. The UID does not grant access, is not a login credential and is not included in public profile/discovery payloads. Users can copy raw digits or explicitly open their device share sheet in Account information. Admin user-management accepts a complete pasted UID (with or without the four-digit display grouping); `@123456789012` still searches a numeric username. Existing role, MFA, verification and status filters remain enforced.

## Data and migration

`UserUid` is a one-to-one mapping. It has a database format constraint, unique index and foreign key. A database insert trigger covers all account creation paths; on collision, the database retries random candidates without replacing a prior UID. The transaction backfills non-deleted users without rewriting the User table, username, timestamps, ledgers or social foreign keys. Existing permanently deleted users are not backfilled. UID changes are rejected by a database trigger. Reversible account deactivation preserves the UID; final anonymization or hard deletion removes it. The user's authorized data export includes their own UID.

The SQL migration obtains a write-conflicting User-table lock while backfilling and uses a 10-second lock acquisition timeout; run against a disposable or authorized staging snapshot first, measure duration on realistic cardinality, and schedule a production window only after recovery evidence and separate merge approval. Do not use `prisma db push` in production: it cannot install the triggers. Keep UID read failures explicit (503 or unavailable) rather than inventing IDs if the migration has not run. A backup restore must preserve already-issued UIDs, replay account deletions and verify erased UID mappings do not return before serving traffic.

## Verification

- Generate Prisma from the active schema.
- Run `npm --prefix backend run test -- --runInBand src/__tests__/vanta-uid.test.ts src/__tests__/admin-user-search.test.ts`.
- Set `VANTA_UID_TEST_DATABASE_URL` to a *disposable loopback* PostgreSQL database ending in `_test`; run `npm --prefix backend run test -- --runInBand src/__tests__/vanta-uid.postgres.integration.test.ts`. The test creates and drops only its own unique schema. It covers preserved IDs/balances/posts, 128 concurrent inserts, a forced collision, exact indexed lookup, immutable UID, reversible deactivation/final erasure and cascade.
- Run frontend tests and build. Verify account settings on mobile and desktop, copy digits, share only the UID using a synthetic account, and search the same UID with an MFA-verified test administrator. Verify a second user cannot see the first user's UID and public profile responses do not include the mapping. Android WebView share chooser requires installed-device confirmation; no native code changes are part of this PR.
- The dedicated UID acceptance workflow uses disposable PostgreSQL. It leaves the existing backup-pinned main CI and secret-scan workflow definitions unchanged.

Do not deploy from this PR or execute its migration against live VANTA until approved.
