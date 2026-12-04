# Automatic media backup release approval

## Trust model

Media capture retains production identity, explicit owner opt-in, dedicated signer, age recipient, storage budget, journal, no-overwrite upload and alert gates. The database and synchronized full-backup runners are unchanged. No new recovery authority or retention permission is granted.

Default mode remains manual exact SHA approval. The opt-in github-ci mode uses the authenticated GitHub REST API, not a self-asserted environment flag or the latest commit alone. Each capture must validate the exact running revision as the current tip or ancestor of protected main in repository alexjr5500/VANTA (ID 1355312671), two pinned workflow definitions at that revision, and the latest successful push-on-main run and all named successful jobs of each workflow. PR-only checks, fork runs, skipped jobs, missing evidence, altered workflow definitions, API errors and unknown modes fail closed. No manual fallback, no stale cache, no retries or writes to GitHub.

Repository owners must configure main protection/rulesets: require PR review and required checks; block force-push and deletion; restrict bypass and changes to workflow files and their referenced test scripts. A protected flag alone does not prove every setting. GitHub maintainers, the reviewed workflow/test code, TLS, GitHub's API and Railway's runtime revision metadata are trust roots. This is release verification, not cryptographic runtime image attestation. A compromised privileged maintainer, runtime, or GitHub account can defeat these controls.

## One-time activation (after CI and release review)

1. Review and merge this PR, confirm the actual production revision and successful exact-SHA **push** workflows (the full PR checks now run on main too). Review branch rules and confirm they are enforced. Do not approve incomplete or failed runs.
2. Create a fine-grained GitHub token restricted to the VANTA repository with **Actions: Read-only**, **Contents: Read-only** and automatic Metadata read. Do not grant write, administration, organization, Railway or storage access. Set expiry and plan rotation; never paste it into logs or chat. Store as a sealed Railway backend secret named VANTA_MEDIA_BACKUP_RELEASE_READ_TOKEN.
3. From an independently trusted local checkout of the reviewed merged revision, compute:
   - `git show <reviewed-sha>:.github/workflows/vanta-pr-checks.yml | sha256sum`
   - `git show <reviewed-sha>:.github/workflows/secret-scan.yml | sha256sum`
   Set VANTA_MEDIA_BACKUP_CI_WORKFLOW_SHA256 and VANTA_MEDIA_BACKUP_SECURITY_WORKFLOW_SHA256 to the corresponding 64-character hashes. Do not derive pins from the unverified running container. Intentional workflow changes require explicit independent review and new pins; normal app changes do not.
4. Stage VANTA_MEDIA_BACKUP_REVISION_MODE=github-ci together with the above settings, leave existing owner opt-in and backup limits untouched. Review unrelated staged changes, verify the latest database backup, and approve the deploy (existing pre-deploy migrations/seed may execute). Keep the old manual SHA for rollback; it is ignored in github-ci mode.
5. In the actual production Railway console run the following read-only command; it calls GitHub with the scoped token, logs no credentials and makes no backup:
   ```sh
   node --input-type=module -e 'import {authorizeMediaRevision} from "/app/backend/scripts/backup-media-release-approval.mjs"; try { console.log(JSON.stringify(await authorizeMediaRevision(process.env))); } catch { console.error("Release approval refused"); process.exitCode=1; }'
   ```
   Confirm mode github-ci, exact running revision, and two successful workflow run IDs. After the scheduled media window, verify journal and encrypted R2 objects and independently restore. Do not claim transfer or recovery from release approval alone.

## Operations

CI on main increases Actions usage. GitHub downtime, token expiry, rate limiting, changed policy pins or incomplete CI at the daily window can block a backup; alert and investigate instead of bypassing. The scheduler keeps the existing window and single-flight policy. The revision check is performed before creating the journal or accessing R2. If rolling back to manual mode, first independently review and explicitly approve the exact running revision, then deploy mode and pin together. Do not clear a synchronized full-backup warning on the basis of media-only evidence. This change does not resolve missing media, create a new backup, or independently recover one.
