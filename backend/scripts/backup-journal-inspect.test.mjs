import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectJournal } from './backup-journal-inspect.mjs';
const id = '61f85a7f-7789-4a79-9063-d7351db8fbcd';
test('inspection is read-only, reports unfinished state and does not expose records', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vanta-journal-inspect-'));
  try {
    assert.equal((await inspectJournal(join(dir, 'absent'))).status, 'missing');
    assert.equal((await inspectJournal(dir)).status, 'empty');
    const file = join(dir, 'current.json');
    await writeFile(file, JSON.stringify({ runId:id, scope:'production', state:'failed', phase:'upload', privateFixture:'do-not-print' }), { mode:0o600 });
    const failed = await inspectJournal(dir);
    assert.equal(failed.status, 'failed');
    assert.equal(failed.phase, 'upload');
    assert.equal(failed.retryEligible, false);
    assert.ok(!JSON.stringify(failed).includes('do-not-print'));
    await writeFile(file, JSON.stringify({runId:id,scope:'production',state:'pending'}));
    assert.equal((await inspectJournal(dir)).status,'pending');
    await writeFile(file, JSON.stringify({runId:id,scope:'production',state:'transfer_verified',verifiedAtMs:123}));
    assert.equal((await inspectJournal(dir)).status,'transfer_verified');
    await mkdir(join(dir, 'writer.lock'));
    const before = (await readdir(dir)).sort();
    assert.equal((await inspectJournal(dir)).status,'reconciliation_required');
    assert.deepEqual((await readdir(dir)).sort(), before);
    await rm(join(dir,'writer.lock'),{recursive:true});
    await writeFile(join(dir,'.journal-leftover'),'fixture');
    assert.equal((await inspectJournal(dir)).status,'reconciliation_required');
    await writeFile(file,'not JSON');
    assert.equal((await inspectJournal(dir)).status,'unreadable_or_invalid');
  } finally { await rm(dir,{recursive:true,force:true}); }
});
