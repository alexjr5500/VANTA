import jwt from 'jsonwebtoken';
import { createHash } from 'crypto';
import { prisma } from '../prisma';
import { complianceService } from './compliance.service';

const TYPE = 'marketingEmail';
const PURPOSE = 'vanta-marketing-unsubscribe';
function secret(): string {
  const key = process.env.VANTA_MARKETING_UNSUBSCRIBE_SECRET;
  if (!key || Buffer.byteLength(key) < 32) throw new Error('Marketing unsubscribe is not configured');
  return key;
}
const emailHash = (email: string) => createHash('sha256').update(email.trim().toLowerCase()).digest('hex');

export async function prepareMarketingRecipient(userId: string) {
  // No promotional email may be sent without a current separate explicit grant.
  // Cookie consent and transactional email permission are never substitutes.
  if (process.env.VANTA_MARKETING_EMAIL_ENABLED !== 'true') return null;
  try {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, emailVerified: true, status: true } });
    if (!user?.email || !user.emailVerified || user.status !== 'ACTIVE') return null;
    const consent = await prisma.consentRecord.findFirst({
      where: { userId, type: { in: [TYPE, TYPE + ':NOT_SET'] } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { type: true, granted: true },
    });
    if (consent?.type !== TYPE || consent.granted !== true) return null;
    const origin = new URL(process.env.FRONTEND_URL || 'https://vanta-nu.vercel.app');
    if (origin.protocol !== 'https:' || origin.username || origin.password) return null;
    const token = jwt.sign({ emailHash: emailHash(user.email) }, secret(), {
      algorithm: 'HS256', subject: user.id, issuer: PURPOSE, audience: PURPOSE, expiresIn: '365d',
    });
    return { email: user.email, unsubscribeUrl: new URL('/unsubscribe', origin.origin).href + '#' + encodeURIComponent(token) };
  } catch { return null; }
}

export async function unsubscribeMarketingEmail(token: unknown): Promise<void> {
  if (typeof token !== 'string' || !token || token.length > 2048) throw new Error('Invalid unsubscribe link');
  const decoded = jwt.verify(token, secret(), { algorithms: ['HS256'], issuer: PURPOSE, audience: PURPOSE });
  if (typeof decoded === 'string' || typeof decoded.sub !== 'string' || typeof decoded.emailHash !== 'string') throw new Error('Invalid unsubscribe link');
  const user = await prisma.user.findUnique({ where: { id: decoded.sub }, select: { email: true } });
  // An old link must not alter the consent for a changed email address.
  if (!user?.email || emailHash(user.email) !== decoded.emailHash) throw new Error('Invalid unsubscribe link');
  await complianceService.updateConsentPreferences(decoded.sub, { marketingEmail: 'denied' }, 'email_unsubscribe');
}
