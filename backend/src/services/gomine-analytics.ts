import { prisma } from '../prisma';
export const GOMINE_ACCOUNT = 'gomine.account_created';
export async function recordGoMineAccount(userId: string, code: unknown, campaignConsent: unknown) {
  // A referral code alone is not permission for optional marketing measurement.
  if (code !== 'GOMINE' || campaignConsent !== true) return;
  try {
    await prisma.analyticsEvent.createMany({ data: [{ id: 'gomine_account_' + userId, eventType: GOMINE_ACCOUNT, userId, source: 'gomine' }], skipDuplicates: true });
  } catch { console.warn('GoMine attribution unavailable'); }
}
export async function gomineSummary(now = new Date()) {
  const createdAt = { gte: new Date(now.getTime() - 30 * 86400000), lte: now };
  const [clicks, registrations] = await Promise.all([
    prisma.analyticsEvent.count({ where: { createdAt, eventType: 'gomine.apk_download_click' } }),
    prisma.analyticsEvent.count({ where: { createdAt, eventType: GOMINE_ACCOUNT } }),
  ]);
  return { clicks, registrations, days: 30, registrationToClickRatio: clicks ? registrations / clicks * 100 : null };
}
