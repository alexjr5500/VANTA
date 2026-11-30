# Production backup activation preflight

This procedure is read-only until the owner explicitly approves the separately verified production release. Do not accept unrelated staged changes, restart the API merely to inspect storage, or alter the existing daily database service.

## Journal evidence

From an authenticated Railway SSH session in the **existing** service container, using the reviewed script from this revision:

- Database backup volume owner: `node /app/backend/scripts/backup-journal-inspect.mjs database`
- Backend media volume owner: `node /app/backend/scripts/backup-journal-inspect.mjs media`
- Backend full-backup volume owner: `node /app/backend/scripts/backup-journal-inspect.mjs full`

The DB cron may not be running when inspected; do not trigger a new backup or move its volume to obtain shell access. If the script is not available on the existing image, use a reviewed read-only equivalent via the authenticated operator shell. Never deploy an inspection-only revision over the production app solely to inspect a journal. The diagnostic does not acquire locks, authorize retries, or modify journals. A missing media journal before first activation is expected but is not evidence of a successful backup. Stop and investigate pending, failed, lock-present, temporary-record, or unreadable states; never remove journal files or locks automatically. Observations are point-in-time and not an exclusive writer fence.

## R2 evidence and configuration

Use the existing read-only transfer watcher from a separate credential-isolated service or owner-controlled terminal with the scoped monitor credentials. Set both DB and media watch flags only when the corresponding writers are activated; do not substitute these scopes for a full set. Preserve the documented baseline and every existing object. Verify complete inventory, marker hashes, storage capacity and incomplete multipart upload status. The watcher is not an independent recovery verifier.

Confirm that the live backend has a real /data mount, correct /data/uploads path, age/tar and pinned backup runtime. Confirm all required VANTA_MEDIA_BACKUP_* settings against mediaConfig in backup-media-daily.mjs. Generate a dedicated Ed25519 media signing key in an owner-controlled secure environment; pin the SHA-256 fingerprint of the SPKI DER public key independently. Store the private signer in the secret store, never in a commit, chat or logs. Verify the dedicated R2 writer's scope; keep the age recovery identity offline. Approve an explicit storage budget after measuring bucket inventory and actual archive size. The existing exact revision guard requires deliberate review for each backend revision; do not remove the guard or auto-approve arbitrary new deployments.

Enable only after staging encrypted capture and isolated restoration pass, the journal and inventory are reconciled, and the owner approves the exact revision and budget. Check the next 03:10–03:59 UTC window for a verified media transfer. Obtain independent owner-operated recovery evidence by authenticating the manifest, verifying ciphertext hashes, decrypting and restoring to isolated resources. Reconcile the historical missing attachment without deleting database records or claiming full media completeness. A database-only backup and a media-only backup do not constitute a synchronized full backup. To clear a full-backup overdue alert, use the approved full-backup maintenance procedure with real all-writer fencing, independently verified recovery, and production rollback safeguards. Never fake a receipt or weaken a freshness threshold.
