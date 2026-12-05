import { createHash } from 'crypto';
import { prisma } from '../prisma';
import { verifyPrivacyReplayBatch, matchesPrivacyReplayCheckpoint } from './privacy-replay-journal.service';

type Checkpoint = Parameters<typeof verifyPrivacyReplayBatch>[3];

// Disposable recovery rehearsal only. The independent journal and its
// authenticated starting/final checkpoints must be supplied by recovery authority.
// Never connect this rehearsal to production or publish the recovered database.
export async function rehearsePrivacyConsentReplay(input: {
  batches: Array<{ bytes: Buffer; signature: Buffer }>;
  publicKeyPem: string;
  initial: Checkpoint;
  final: Checkpoint;
}) {
  if (process.env.CI !== 'true' || process.env.VANTA_RUN_PRIVACY_INTEGRATION !== '1' ||
      process.env.DATABASE_URL !== 'postgresql://test:test@127.0.0.1:5432/vanta_privacy_test?schema=public') {
    throw new Error('Consent replay rehearsal requires disposable database');
  }
  if (!Array.isArray(input.batches) || input.batches.length < 1 || input.batches.length > 20) throw new Error('Invalid replay batch count');
  let checkpoint = input.initial;
  const entries: ReturnType<typeof verifyPrivacyReplayBatch>['entries'] = [];
  for (const b of input.batches) {
    const result = verifyPrivacyReplayBatch(b.bytes, b.signature, input.publicKeyPem, checkpoint);
    checkpoint = result.checkpoint;
    entries.push(...result.entries);
    if (entries.length > 500) throw new Error('Replay rehearsal exceeds event bound');
  }
  if (!matchesPrivacyReplayCheckpoint(checkpoint, input.final)) throw new Error('Incomplete privacy replay journal');
  const latest = new Map<string, typeof entries[number]>();
  for (const e of entries) {
    if (e.kind !== 'consent_changed') throw new Error('Account or media replay requires separate reconciliation');
    const key = e.userId + ':' + e.consentType;
    const prior = latest.get(key);
    if (prior && Date.parse(prior.at) > Date.parse(e.at)) throw new Error('Nonmonotonic consent journal');
    latest.set(key, e);
  }
  return prisma.$transaction(async tx => {
    let applied = 0, unchanged = 0;
    for (const e of latest.values()) {
      // Never re-enable marketing/analytics by restoring a historical grant.
      const type = e.state === 'denied' ? e.consentType! : e.consentType + ':NOT_SET';
      const createdAt = new Date(e.at);
      const current = await tx.consentRecord.findFirst({ where: { userId: e.userId, type: { in: [e.consentType!, e.consentType + ':NOT_SET'] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
      const replayId = 'privacy-replay-' + createHash('sha256').update(JSON.stringify([input.initial.source, e.userId, e.consentType, e.sequence, e.at, type])).digest('hex');
      if (current?.type === type && !current.granted && current.createdAt >= createdAt) { unchanged++; continue; }
      if (current && current.createdAt >= createdAt) throw new Error('Conflicting restored consent requires reconciliation');
      await tx.consentRecord.create({ data: { id: replayId, userId: e.userId, type, granted: false, createdAt } });
      applied++;
    }
    return { applied, unchanged, checkpoint, publicationAuthorized: false as const };
  });
}
