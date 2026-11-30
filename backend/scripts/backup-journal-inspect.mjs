import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openBackupJournal } from './backup-operational-adapters.mjs';

// Operator-only, read-only diagnostic. Never acquire/release a writer lock,
// create directories, print journal bodies or credentials, or reconcile attempts.
const roots = {
  database: ['/backup-control', '/backup-control/db-only'],
  media: ['/data', '/data/.vanta-media-backup-control'],
  full: ['/data', '/data/.vanta-backup-control'],
};
const safeTime = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
export async function inspectJournal(dir) {
  try {
    let s;
    try { s = await lstat(dir); } catch (e) {
      if (e.code === 'ENOENT') return { status: 'missing', retryEligible: false };
      throw e;
    }
    if (!s.isDirectory() || await realpath(dir) !== dir ||
        (s.mode & 0o777) !== 0o700 || s.uid !== process.getuid()) throw Error('invalid');
    const journal = await openBackupJournal(dir);
    const before = await readdir(dir);
    if (before.length > 10000) throw Error('invalid');
    const current = await journal.readCurrent();
    const after = await readdir(dir);
    if (after.length > 10000) throw Error('invalid');
    const names = [...new Set([...before, ...after])];
    const writerLockPresent = names.includes('writer.lock');
    const temporaryJournalPresent = names.some(n => n.startsWith('.journal-'));
    const changed = JSON.stringify(before.sort()) !== JSON.stringify(after.sort());
    const status = changed || writerLockPresent || temporaryJournalPresent ? 'reconciliation_required'
      : current?.state ?? 'empty';
    return {
      status, writerLockPresent, temporaryJournalPresent,
      runId: current?.runId ?? null,
      capturedAtMs: safeTime(current?.capturedAtMs),
      verifiedAtMs: safeTime(current?.verifiedAtMs),
      failedAtMs: safeTime(current?.failedAtMs),
      phase: typeof current?.phase === 'string' && /^[a-z_]{1,32}$/.test(current.phase) ? current.phase : null,
      // An observation cannot grant retry, restore, retention or activation authority.
      retryEligible: false,
    };
  } catch { return { status: 'unreadable_or_invalid', retryEligible: false }; }
}
async function main() {
  const scope = process.argv[2];
  if (!Object.hasOwn(roots, scope) || process.argv.length !== 3) throw Error('scope');
  const [mount, dir] = roots[scope];
  const mountInfo = await readFile('/proc/self/mountinfo', 'utf8');
  if (!mountInfo.split('\n').some(l => l.split(' ')[4] === mount) ||
      await realpath(mount) !== mount) throw Error('mount');
  const result = await inspectJournal(dir);
  console.log(JSON.stringify({ scope, observationOnly: true, ...result }));
  if (result.status !== 'transfer_verified') process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(); } catch {
    console.error(JSON.stringify({ status: 'preflight_refused', observationOnly: true }));
    process.exitCode = 1;
  }
}
