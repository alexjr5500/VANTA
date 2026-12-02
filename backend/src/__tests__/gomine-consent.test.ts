jest.mock('../prisma', () => ({ prisma: { analyticsEvent: { createMany: jest.fn() } } }));
import { prisma } from '../prisma';
import { recordGoMineAccount } from '../services/gomine-analytics';

describe('GoMine registration attribution', () => {
  beforeEach(() => { jest.clearAllMocks(); });
  test.each([undefined, false, 'true', 1, null])('rejects missing or non-boolean consent (%s)', async (consent) => {
    await recordGoMineAccount('synthetic-account', 'GOMINE', consent);
    expect(prisma.analyticsEvent.createMany).not.toHaveBeenCalled();
  });
  test('does not attribute an unrelated code', async () => {
    await recordGoMineAccount('synthetic-account', 'OTHER', true);
    expect(prisma.analyticsEvent.createMany).not.toHaveBeenCalled();
  });
  test('deduplicates explicitly permitted registrations', async () => {
    await recordGoMineAccount('synthetic-account', 'GOMINE', true);
    expect(prisma.analyticsEvent.createMany).toHaveBeenCalledWith({
      data: [{ id: 'gomine_account_synthetic-account', eventType: 'gomine.account_created', userId: 'synthetic-account', source: 'gomine' }],
      skipDuplicates: true,
    });
  });
});
