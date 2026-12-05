import { createHash, createPublicKey, verify } from 'crypto';

type Entry = { sequence: number; kind: 'account_erased' | 'media_erased' | 'consent_changed'; userId: string; at: string; fileId?: string; consentType?: string; state?: 'granted' | 'denied' | 'not_set' };
type Batch = { version: 1; source: string; snapshot: string; from: number; through: number; previous: string; entries: Entry[] };
type Checkpoint = { source: string; snapshot: string; sequence: number; digest: string };
const id = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(s);
const digest = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const seq = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const types = ['analytics','personalization','marketing','marketingEmail','aiFeatures','notifications','cookies'];
function assert(condition: unknown): asserts condition { if (!condition) throw new Error('Invalid privacy replay journal evidence'); }

// Bytes must come from the independent off-snapshot journal, never the restore
// being verified. Trust the checkpoint/key only from a separately pinned
// recovery authority. This authenticates one bounded batch, NOT global completeness.
export function verifyPrivacyReplayBatch(bytes: Buffer, signature: Buffer, publicKeyPem: string, prior: Checkpoint): { entries: Entry[]; checkpoint: Checkpoint } {
  assert(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 256 * 1024);
  assert(Buffer.isBuffer(signature) && signature.length === 64);
  assert(prior && id(prior.source) && id(prior.snapshot) && seq(prior.sequence) && digest(prior.digest));
  const key = createPublicKey(publicKeyPem);
  assert(key.asymmetricKeyType === 'ed25519' && verify(null, bytes, key, signature));
  const b: Batch = JSON.parse(bytes.toString('utf8'));
  assert(b && b.version === 1 && b.source === prior.source && b.snapshot === prior.snapshot &&
    seq(b.from) && seq(b.through) && b.from === prior.sequence + 1 && b.previous === prior.digest &&
    Array.isArray(b.entries) && b.entries.length >= 1 && b.entries.length <= 500 &&
    b.through === b.from + b.entries.length - 1);
  assert(Object.keys(b).sort().join(',') === 'entries,from,previous,snapshot,source,through,version');
  for (let i = 0; i < b.entries.length; i++) {
    const e = b.entries[i];
    assert(e && e.sequence === b.from + i && id(e.userId) && typeof e.at === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(e.at) && Number.isFinite(Date.parse(e.at)) &&
      new Date(e.at).toISOString() === e.at);
    const keys = Object.keys(e).sort().join(',');
    if (e.kind === 'account_erased') assert(keys === 'at,kind,sequence,userId');
    else if (e.kind === 'media_erased') assert(keys === 'at,fileId,kind,sequence,userId' && id(e.fileId));
    else if (e.kind === 'consent_changed') assert(keys === 'at,consentType,kind,sequence,state,userId' &&
      types.includes(e.consentType || '') && ['granted','denied','not_set'].includes(e.state || ''));
    else assert(false);
  }
  return { entries: b.entries, checkpoint: { source: b.source, snapshot: b.snapshot, sequence: b.through, digest: createHash('sha256').update(bytes).digest('hex') } };
}

// An independently authenticated final checkpoint is mandatory. A valid
// prefix cannot be presented as the complete replay. No publication authority.
export function matchesPrivacyReplayCheckpoint(actual: Checkpoint, trustedFinal: Checkpoint): boolean {
  return !!actual && !!trustedFinal && id(actual.source) && id(actual.snapshot) && seq(actual.sequence) &&
    digest(actual.digest) && actual.source === trustedFinal.source && actual.snapshot === trustedFinal.snapshot &&
    actual.sequence === trustedFinal.sequence && actual.digest === trustedFinal.digest;
}
