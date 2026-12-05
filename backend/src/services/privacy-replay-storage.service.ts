import { constants, promises as fs } from 'fs';
import path from 'path';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'crypto';
import { verifyPrivacyReplayBatch } from './privacy-replay-journal.service';

type Checkpoint = Parameters<typeof verifyPrivacyReplayBatch>[3];
const MAX_BYTES = 256 * 1024;
const MAGIC = Buffer.from('VPRJ1');
const aad = (prior: Checkpoint) => Buffer.from(JSON.stringify([prior.source, prior.snapshot, prior.sequence, prior.digest]));
function requireSafe(condition: unknown): asserts condition { if (!condition) throw new Error('Invalid privacy replay storage'); }

async function syncDirectory(root: string) {
  const handle = await fs.open(root, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try { await handle.sync(); } finally { await handle.close(); }
}

// A dedicated private durable control directory must be provisioned outside
// the snapshot and not mounted by the application database. This adapter
// never creates a directory, key, checkpoint or production storage policy.
async function location(root: string, prior: Checkpoint, key: Buffer) {
  requireSafe(Buffer.isBuffer(key) && key.length === 32);
  requireSafe(typeof root === 'string' && path.isAbsolute(root) && path.resolve(root) === root && await fs.realpath(root) === root);
  const st = await fs.lstat(root);
  requireSafe(st.isDirectory() && (st.mode & 0o777) === 0o700 && typeof process.getuid === 'function' && st.uid === process.getuid());
  requireSafe(prior && /^[A-Za-z0-9_-]{1,128}$/.test(prior.source) && /^[A-Za-z0-9_-]{1,128}$/.test(prior.snapshot) &&
    Number.isSafeInteger(prior.sequence) && prior.sequence >= 0 && prior.sequence < Number.MAX_SAFE_INTEGER && /^[a-f0-9]{64}$/.test(prior.digest));
  // A directory is dedicated to one source/snapshot. A unique position must
  // never be overwritten, even by a valid alternative signed chain.
  return path.join(root, 'batch-' + String(prior.sequence + 1).padStart(16,'0') + '.enc');
}

export async function readStoredPrivacyReplayBatch(root: string, prior: Checkpoint, key: Buffer, publicKeyPem: string) {
  const target = await location(root, prior, key);
  const fd = await fs.open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let encrypted: Buffer;
  try {
    const st = await fd.stat();
    requireSafe(st.isFile() && (st.mode & 0o777) === 0o600 && st.uid === process.getuid!() &&
      st.size > MAGIC.length + 12 + 16 + 64 && st.size <= MAX_BYTES + MAGIC.length + 12 + 16 + 64);
    encrypted = await fd.readFile();
    requireSafe(encrypted.length === st.size);
  } finally { await fd.close(); }
  requireSafe(encrypted.subarray(0,MAGIC.length).equals(MAGIC));
  const nonce = encrypted.subarray(5,17), tag = encrypted.subarray(17,33);
  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAAD(aad(prior)); decipher.setAuthTag(tag);
  const payload = Buffer.concat([decipher.update(encrypted.subarray(33)),decipher.final()]);
  const signature = payload.subarray(0,64), bytes = payload.subarray(64);
  const verified = verifyPrivacyReplayBatch(bytes, signature, publicKeyPem, prior);
  return { bytes, signature, checkpoint: verified.checkpoint };
}

export async function storePrivacyReplayBatch(root: string, prior: Checkpoint, key: Buffer, publicKeyPem: string, batch: { bytes: Buffer; signature: Buffer }) {
  const result = verifyPrivacyReplayBatch(batch.bytes,batch.signature,publicKeyPem,prior);
  const target = await location(root,prior,key);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(aad(prior));
  const ciphertext = Buffer.concat([cipher.update(Buffer.concat([batch.signature,batch.bytes])),cipher.final()]);
  const envelope = Buffer.concat([MAGIC,nonce,cipher.getAuthTag(),ciphertext]);
  const temp = path.join(root,'.pending-'+randomUUID());
  const fd = await fs.open(temp,'wx',0o600);
  try {
    try { await fd.writeFile(envelope); await fd.sync(); } finally { await fd.close(); }
    // Atomic no-overwrite publication on the SAME filesystem. A crash before
    // link leaves only an unpublished temp; a crash after link permits
    // verification of the exact committed batch. Never replace a conflict.
    try { await fs.link(temp,target); }
    catch (err: any) {
      if (err?.code !== 'EEXIST') throw err;
      const existing = await readStoredPrivacyReplayBatch(root,prior,key,publicKeyPem);
      requireSafe(existing.bytes.equals(batch.bytes) && existing.signature.equals(batch.signature));
    }
    await syncDirectory(root);
    return result.checkpoint;
  } finally {
    await fs.unlink(temp);
    await syncDirectory(root);
  }
}
