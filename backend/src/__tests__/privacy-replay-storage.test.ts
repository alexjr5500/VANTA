import { generateKeyPairSync, randomBytes, sign } from 'crypto';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { readStoredPrivacyReplayBatch, storePrivacyReplayBatch } from '../services/privacy-replay-storage.service';

describe('independent privacy journal storage', () => {
  let root: string;
  const key = randomBytes(32);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const prior = { source: 'synthetic', snapshot: 'restore_fixture', sequence: 0, digest: 'a'.repeat(64) };
  const batch = (userId = 'synthetic-user') => {
    const bytes = Buffer.from(JSON.stringify({ version: 1, source: prior.source, snapshot: prior.snapshot, from: 1, through: 1, previous: prior.digest,
      entries: [{ sequence: 1, kind: 'account_erased', userId, at: '2026-12-05T00:00:00.000Z' }] }));
    return { bytes, signature: sign(null, bytes, privateKey) };
  };
  beforeEach(async () => { root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'vanta-journal-'))); await fs.chmod(root,0o700); });
  afterEach(async () => { await fs.rm(root,{recursive:true,force:true}); });
  test('reopens encrypted, signed batches and preserves immutable positions', async () => {
    const item = batch();
    const checkpoint = await storePrivacyReplayBatch(root,prior,key,pem,item);
    expect(checkpoint.sequence).toBe(1);
    const files = await fs.readdir(root);
    expect(files).toEqual(['batch-0000000000000001.enc']);
    const target = path.join(root,files[0]);
    const encrypted = await fs.readFile(target);
    expect(encrypted.includes(Buffer.from('synthetic-user'))).toBe(false);
    expect((await fs.stat(target)).mode & 0o777).toBe(0o600);
    expect(await readStoredPrivacyReplayBatch(root,prior,key,pem)).toEqual({...item,checkpoint});
    await expect(storePrivacyReplayBatch(root,prior,key,pem,item)).resolves.toEqual(checkpoint);
    await expect(storePrivacyReplayBatch(root,prior,key,pem,batch('other-user'))).rejects.toThrow();
    expect(await fs.readFile(target)).toEqual(encrypted);
    await expect(readStoredPrivacyReplayBatch(root,prior,randomBytes(32),pem)).rejects.toThrow();
    await expect(readStoredPrivacyReplayBatch(root,{...prior,snapshot:'other'},key,pem)).rejects.toThrow();
    encrypted[encrypted.length-1] ^= 1;
    await fs.writeFile(target,encrypted);
    await expect(readStoredPrivacyReplayBatch(root,prior,key,pem)).rejects.toThrow();
  });
  test('refuses unsafe directories and symlink destinations without changing unrelated files', async () => {
    await fs.chmod(root,0o755);
    await expect(storePrivacyReplayBatch(root,prior,key,pem,batch())).rejects.toThrow();
    await fs.chmod(root,0o700);
    const unrelated = path.join(root,'unrelated');
    await fs.writeFile(unrelated,'keep',{mode:0o600});
    await fs.symlink(unrelated,path.join(root,'batch-0000000000000001.enc'));
    await expect(storePrivacyReplayBatch(root,prior,key,pem,batch())).rejects.toThrow();
    expect(await fs.readFile(unrelated,'utf8')).toBe('keep');
  });
});
