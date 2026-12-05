import { generateKeyPairSync, sign } from 'crypto';
import { verifyPrivacyReplayBatch, matchesPrivacyReplayCheckpoint } from '../services/privacy-replay-journal.service';

describe('privacy replay journal evidence', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const prior = { source: 'production', snapshot: 'backup_1', sequence: 7, digest: 'a'.repeat(64) };
  const entry = { sequence: 8, kind: 'account_erased', userId: 'fixture-user', at: '2026-12-05T00:00:00.000Z' };
  const batch = { version: 1, source: prior.source, snapshot: prior.snapshot, from: 8, through: 8, previous: prior.digest, entries: [entry] };
  const signed = (value: unknown) => {
    const bytes = Buffer.from(JSON.stringify(value));
    return { bytes, signature: sign(null, bytes, privateKey) };
  };
  const verifyBatch = (value: unknown) => {
    const x = signed(value);
    return verifyPrivacyReplayBatch(x.bytes, x.signature, pem, prior);
  };
  test('authenticates one bounded batch and links its next checkpoint', () => {
    const verified = verifyBatch(batch);
    expect(verified.entries).toEqual([entry]);
    expect(verified.checkpoint.sequence).toBe(8);
    expect(matchesPrivacyReplayCheckpoint(verified.checkpoint, verified.checkpoint)).toBe(true);
    expect(matchesPrivacyReplayCheckpoint(verified.checkpoint, { ...verified.checkpoint, sequence: 9 })).toBe(false);
    const next = signed({ ...batch, from: 9, through: 9, previous: verified.checkpoint.digest, entries: [{ ...entry, sequence: 9, kind: 'media_erased', fileId: 'fixture-file' }] });
    expect(verifyPrivacyReplayBatch(next.bytes, next.signature, pem, verified.checkpoint).checkpoint.sequence).toBe(9);
  });
  test('rejects altered bytes and a different signer', () => {
    const x = signed(batch);
    const altered = Buffer.from(JSON.stringify({ ...batch, entries: [{ ...entry, userId: 'other-user' }] }));
    expect(() => verifyPrivacyReplayBatch(altered, x.signature, pem, prior)).toThrow();
    const other = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString();
    expect(() => verifyPrivacyReplayBatch(x.bytes, x.signature, other, prior)).toThrow();
  });
  test('rejects correctly signed but wrong snapshot, source, gap, predecessor and schema', () => {
    for (const invalid of [
      { ...batch, snapshot: 'backup_2' },
      { ...batch, source: 'staging' },
      { ...batch, from: 9, through: 9, entries: [{ ...entry, sequence: 9 }] },
      { ...batch, previous: 'b'.repeat(64) },
      { ...batch, through: 10 },
      { ...batch, entries: [{ ...entry, at: '2026-02-30T00:00:00.000Z' }] },
      { ...batch, entries: [{ ...entry, email: 'unnecessary@example.invalid' }] },
      { ...batch, entries: [{ ...entry, kind: 'consent_changed', consentType: 'analytics', state: 'unknown' }] },
    ]) expect(() => verifyBatch(invalid)).toThrow();
  });
});
