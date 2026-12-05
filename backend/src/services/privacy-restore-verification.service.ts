import { Prisma } from '@prisma/client';

type ExpectedPrivacyState = {
  accounts: Array<{ userId: string; erasedAt: Date }>;
  media: Array<{ fileId: string; ownerId: string; erasedAt: Date }>;
  consent: Array<{ userId: string; type: string; state: 'denied' | 'not_set'; changedAt: Date }>;
};
const consentKeys = ['analytics','personalization','marketing','marketingEmail','aiFeatures','notifications','cookies'];
const validId = (id: string) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id);
const validTime = (d: Date) => d instanceof Date && Number.isFinite(d.getTime());

// Read-only verifier for one bounded batch from an independently authenticated
// post-snapshot journal. Caller must supply an isolated restore transaction.
// This does NOT attest journal completeness, provider storage or authorize promotion.
export async function verifyRestoredPrivacyState(tx: Prisma.TransactionClient, expected: ExpectedPrivacyState) {
  if (!expected || ![expected.accounts,expected.media,expected.consent].every(a => Array.isArray(a) && a.length <= 500) ||
      expected.accounts.some(a => !validId(a.userId) || !validTime(a.erasedAt)) ||
      expected.media.some(m => !validId(m.fileId) || !validId(m.ownerId) || !validTime(m.erasedAt)) ||
      expected.consent.some(c => !validId(c.userId) || !consentKeys.includes(c.type) || !['denied','not_set'].includes(c.state) || !validTime(c.changedAt))) {
    throw new Error('Invalid privacy replay evidence batch');
  }
  let accountsFailed = 0, mediaFailed = 0, consentFailed = 0;
  for (const a of expected.accounts) {
    const user = await tx.user.findUnique({ where: { id: a.userId }, select: { status: true, email: true, username: true, phone: true, phoneNumber: true, passwordHash: true, avatar: true, twoFactorSecret: true, rememberMeToken: true } });
    const deletion = await tx.accountDeactivation.findUnique({ where: { userId: a.userId }, select: { status: true, permanentlyDeletedAt: true } });
    const sessions = await tx.session.count({ where: { userId: a.userId } });
    if (!user || user.status !== 'DELETED' || user.email !== 'deleted-' + a.userId + '@vanta.app' || user.username !== 'deleted_' + a.userId ||
      user.phone || user.phoneNumber || user.passwordHash || user.avatar || user.twoFactorSecret || user.rememberMeToken ||
      deletion?.status !== 'DELETED' || !deletion.permanentlyDeletedAt || deletion.permanentlyDeletedAt < a.erasedAt || sessions !== 0) accountsFailed++;
  }
  for (const m of expected.media) {
    const file = await tx.uploadedFile.findUnique({ where: { id: m.fileId }, select: { userId: true, deletedAt: true } });
    if (!file || file.userId !== m.ownerId || !file.deletedAt || file.deletedAt < m.erasedAt) mediaFailed++;
  }
  for (const c of expected.consent) {
    const latest = await tx.consentRecord.findFirst({
      where: { userId: c.userId, type: { in: [c.type, c.type + ':NOT_SET'] } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { type: true, granted: true, createdAt: true },
    });
    const state = latest?.type.endsWith(':NOT_SET') ? 'not_set' : latest?.granted === false ? 'denied' : 'granted';
    if (!latest || latest.createdAt < c.changedAt || state !== c.state) consentFailed++;
  }
  return { accountsChecked: expected.accounts.length, mediaChecked: expected.media.length, consentChecked: expected.consent.length, accountsFailed, mediaFailed, consentFailed, matchesBatch: accountsFailed + mediaFailed + consentFailed === 0, publicationAuthorized: false as const };
}
