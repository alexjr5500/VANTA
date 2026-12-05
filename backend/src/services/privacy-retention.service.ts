import fs from 'fs';
import path from 'path';
import { prisma } from '../prisma';
import { config } from '../security/config';

// Financial, security, moderation and consent evidence is not in this list.
export const optionalRetentionEvents = ['page_view', 'screen_view', 'feature_use', 'referral_click', 'ad_view', 'ad_click', 'gomine.apk_download_click', 'gomine.account_created'];
const DAY = 86_400_000;
export function retentionCutoff(now: Date, days: number): Date {
  if (!Number.isSafeInteger(days) || days < 1 || days > 3650 || !Number.isFinite(now.getTime())) {
    throw new Error('Invalid privacy retention configuration');
  }
  return new Date(now.getTime() - days * DAY);
}

// These are expired authentication artifacts, not the tamper-evident security
// log. Use each artifact's stored expiry rather than inventing retention periods.
export async function purgeExpiredAuthArtifacts(now: Date) {
  if (!Number.isFinite(now.getTime())) throw new Error('Invalid expiry cutoff');
  const where = { expiresAt: { lt: now } };
  const reset = await prisma.passwordResetToken.findMany({ where, select: { id: true }, orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }], take: 500 });
  const challenges = await prisma.twoFactorLoginChallenge.findMany({ where, select: { id: true }, orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }], take: 500 });
  const passwordResets = reset.length ? (await prisma.passwordResetToken.deleteMany({ where: { ...where, id: { in: reset.map(x => x.id) } } })).count : 0;
  const loginChallenges = challenges.length ? (await prisma.twoFactorLoginChallenge.deleteMany({ where: { ...where, id: { in: challenges.map(x => x.id) } } })).count : 0;
  return { passwordResets, loginChallenges };
}

export async function sweepPrivacyRetention(now = new Date()) {
  const cutoff = retentionCutoff(now, config.compliance.dataRetentionDays);
  const where = { eventType: { in: optionalRetentionEvents }, createdAt: { lt: cutoff } };
  const events = await prisma.analyticsEvent.findMany({ where, select: { id: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 500 });
  const analytics = events.length ? (await prisma.analyticsEvent.deleteMany({ where: { ...where, id: { in: events.map(e => e.id) } } })).count : 0;

  // Missing files on ephemeral replicas do not prove physical erasure.
  let expiredExports = 0, failed = 0;
  if (process.env.VANTA_PRIVACY_EXPORT_SHARED_STORAGE === 'true') {
    const root = path.resolve(process.env.VANTA_PRIVACY_EXPORT_STORAGE_DIR || path.resolve(__dirname, '../../exports'));
    // Require the shared archive directory to be present and canonical before
    // accepting ENOENT as evidence that an individual archive is gone.
    if (await fs.promises.realpath(root) !== root) throw new Error('Unsafe archive directory');
    const expired = await prisma.dataExportRequest.findMany({
      where: { expiresAt: { lte: now }, filePath: { not: null } },
      select: { id: true, filePath: true, updatedAt: true }, orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }], take: 50,
    });
    for (const item of expired) {
      try {
        if (!item.filePath || path.dirname(path.resolve(item.filePath)) !== root || !/^vanta-export-[A-Za-z0-9_-]+\.zip$/.test(path.basename(item.filePath))) throw new Error('Unsafe archive reference');
        // Refuse symlinked directories; unlink only the intended archive.
        if (await fs.promises.realpath(root) !== root) throw new Error('Unsafe archive directory');
        // Legacy or corrupted references may share a filename. Never unlink
        // an archive while any other request still points at that same path.
        const alias = await prisma.dataExportRequest.findFirst({
          where: { id: { not: item.id }, filePath: item.filePath }, select: { id: true },
        });
        if (alias) throw new Error('Shared archive reference requires review');
        try { await fs.promises.unlink(item.filePath); } catch (err: any) { if (err?.code !== 'ENOENT') throw err; }
        const result = await prisma.dataExportRequest.updateMany({
          where: { id: item.id, filePath: item.filePath, expiresAt: { lte: now } },
          data: { filePath: null, status: 'EXPIRED' },
        });
        expiredExports += result.count;
      } catch {
        failed++;
        // Rotate failed rows to prevent one malformed archive from blocking
        // the remainder of the bounded queue. Never discard its storage reference.
        await prisma.dataExportRequest.updateMany({
          where: { id: item.id, filePath: item.filePath, updatedAt: item.updatedAt, expiresAt: { lte: now } },
          data: { updatedAt: now },
        });
      }
    }
  }
  const auth = await purgeExpiredAuthArtifacts(now);
  return { analytics, exports: expiredExports, failed, ...auth, exportsEnabled: process.env.VANTA_PRIVACY_EXPORT_SHARED_STORAGE === 'true' };
}
