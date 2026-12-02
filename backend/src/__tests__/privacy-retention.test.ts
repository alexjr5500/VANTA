jest.mock('../prisma', () => ({ prisma: { analyticsEvent: { findMany: jest.fn(), deleteMany: jest.fn() }, dataExportRequest: { findMany: jest.fn() }, passwordResetToken: { findMany: jest.fn(), deleteMany: jest.fn() }, twoFactorLoginChallenge: { findMany: jest.fn(), deleteMany: jest.fn() } } }));
jest.mock('../security/config', () => ({ config: { compliance: { dataRetentionDays: 730 } } }));
import { prisma } from '../prisma';
import { retentionCutoff, sweepPrivacyRetention, optionalRetentionEvents, purgeExpiredAuthArtifacts } from '../services/privacy-retention.service';

describe('privacy retention bounds', () => {
  const original = process.env.VANTA_PRIVACY_EXPORT_SHARED_STORAGE;
  beforeEach(() => { jest.clearAllMocks(); delete process.env.VANTA_PRIVACY_EXPORT_SHARED_STORAGE; (prisma.passwordResetToken.findMany as jest.Mock).mockResolvedValue([]); (prisma.twoFactorLoginChallenge.findMany as jest.Mock).mockResolvedValue([]); });
  afterEach(() => { if (original === undefined) delete process.env.VANTA_PRIVACY_EXPORT_SHARED_STORAGE; else process.env.VANTA_PRIVACY_EXPORT_SHARED_STORAGE = original; });
  test.each([0, -1, NaN, 1.5, 100000])('rejects invalid retention %s', days => {
    expect(() => retentionCutoff(new Date('2026-12-02'), days)).toThrow('Invalid privacy retention configuration');
  });
  test('only purges expired reset and login artifacts selected in bounded batches', async () => {
    const now = new Date('2026-12-02T00:00:00Z');
    (prisma.passwordResetToken.findMany as jest.Mock).mockResolvedValue([{ id: 'reset-1' }]);
    (prisma.twoFactorLoginChallenge.findMany as jest.Mock).mockResolvedValue([{ id: 'challenge-1' }]);
    (prisma.passwordResetToken.deleteMany as jest.Mock).mockResolvedValue({ count: 1 });
    (prisma.twoFactorLoginChallenge.deleteMany as jest.Mock).mockResolvedValue({ count: 1 });
    await expect(purgeExpiredAuthArtifacts(now)).resolves.toEqual({ passwordResets: 1, loginChallenges: 1 });
    expect(prisma.passwordResetToken.deleteMany).toHaveBeenCalledWith({ where: { expiresAt: { lt: now }, id: { in: ['reset-1'] } } });
    expect(prisma.twoFactorLoginChallenge.deleteMany).toHaveBeenCalledWith({ where: { expiresAt: { lt: now }, id: { in: ['challenge-1'] } } });
  });
  test('only deletes a bounded batch of expired optional event IDs', async () => {
    (prisma.analyticsEvent.findMany as jest.Mock).mockResolvedValue([{ id: 'expired' }]);
    (prisma.analyticsEvent.deleteMany as jest.Mock).mockResolvedValue({ count: 1 });
    const now = new Date('2026-12-02T00:00:00Z');
    const where = { eventType: { in: optionalRetentionEvents }, createdAt: { lt: retentionCutoff(now, 730) } };
    await expect(sweepPrivacyRetention(now)).resolves.toMatchObject({ analytics: 1, exports: 0, exportsEnabled: false });
    expect(prisma.analyticsEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({ where, take: 500 }));
    expect(prisma.analyticsEvent.deleteMany).toHaveBeenCalledWith({ where: { ...where, id: { in: ['expired'] } } });
    expect(optionalRetentionEvents).not.toContain('GIFT_SENT');
    expect(prisma.dataExportRequest.findMany).not.toHaveBeenCalled();
  });
});
