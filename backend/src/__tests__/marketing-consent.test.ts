jest.mock('../prisma', () => ({ prisma: { user: { findUnique: jest.fn() }, consentRecord: { findFirst: jest.fn() } } }));
jest.mock('../services/compliance.service', () => ({ complianceService: { updateConsentPreferences: jest.fn() } }));
import { prisma } from '../prisma';
import { complianceService } from '../services/compliance.service';
import { prepareMarketingRecipient, unsubscribeMarketingEmail } from '../services/marketing-consent.service';

describe('promotional email suppression', () => {
  const env = { ...process.env };
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.VANTA_MARKETING_EMAIL_ENABLED = 'true';
    process.env.VANTA_MARKETING_UNSUBSCRIBE_SECRET = 'unit-test-only-secret-with-at-least-32-bytes';
    process.env.FRONTEND_URL = 'https://vanta.example';
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: 'test-user', email: 'test@example.com', status: 'ACTIVE', emailVerified: true });
    (prisma.consentRecord.findFirst as jest.Mock).mockResolvedValue({ type: 'marketingEmail', granted: true });
  });
  afterEach(() => { for (const key of ['VANTA_MARKETING_EMAIL_ENABLED', 'VANTA_MARKETING_UNSUBSCRIBE_SECRET', 'FRONTEND_URL']) { if (env[key] === undefined) delete process.env[key]; else process.env[key] = env[key]; } });
  test.each([null, { type: 'marketingEmail', granted: false }, { type: 'marketingEmail:NOT_SET', granted: false }, { type: 'marketing', granted: true }])('fails closed for absent or revoked email consent', async record => {
    (prisma.consentRecord.findFirst as jest.Mock).mockResolvedValue(record);
    await expect(prepareMarketingRecipient('test-user')).resolves.toBeNull();
  });
  test('signed link withdraws only promotional email consent', async () => {
    const recipient = await prepareMarketingRecipient('test-user');
    expect(recipient?.unsubscribeUrl).toContain('https://vanta.example/unsubscribe#');
    const token = decodeURIComponent(new URL(recipient!.unsubscribeUrl).hash.slice(1));
    await unsubscribeMarketingEmail(token);
    expect(complianceService.updateConsentPreferences).toHaveBeenCalledWith('test-user', { marketingEmail: 'denied' }, 'email_unsubscribe');
    await expect(unsubscribeMarketingEmail(token + 'tampered')).rejects.toThrow();
  });
  test('disabled marketing does not prepare a recipient', async () => {
    delete process.env.VANTA_MARKETING_EMAIL_ENABLED;
    await expect(prepareMarketingRecipient('test-user')).resolves.toBeNull();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});
