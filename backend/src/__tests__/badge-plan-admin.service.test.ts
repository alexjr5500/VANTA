import { prisma } from '../prisma';
import { appendAuditLog } from '../security/auditLog';
import { archiveAdminBadgePlan, listAdminBadgePlans, saveAdminBadgePlan, setAdminBadgePlanActive } from '../services/badge-plan-admin.service';
import { toBadgePurchasePlan } from '../services/badge-plan-catalog.service';

jest.mock('../prisma', () => ({ prisma: {
  $transaction: jest.fn(),
  subscriptionPlan: { findMany: jest.fn() },
} }));
jest.mock('../security/auditLog', () => ({ appendAuditLog: jest.fn() }));

const actor = { userId: 'admin' };
const input = { name: 'Blue Verified', durationMonths: 1, price: 7, badgeType: 'BLUE', description: null, isActive: true };
const row = { ...input, id: 'blue', currency: 'USD', catalogManaged: true, archivedAt: null, sortOrder: 0, benefits: null };
const tx = {
  $queryRaw: jest.fn(),
  subscriptionPlan: {
    findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn(),
  },
  verificationPurchase: { count: jest.fn() },
  creatorMembership: { count: jest.fn() },
  cryptoPayment: { count: jest.fn() },
  verificationBadge: { count: jest.fn() },
};

beforeEach(() => {
  jest.clearAllMocks();
  (prisma.$transaction as jest.Mock).mockImplementation(async fn => fn(tx));
  tx.subscriptionPlan.findUnique.mockResolvedValue(row);
  tx.subscriptionPlan.create.mockImplementation(async ({ data }) => ({ ...row, ...data }));
  tx.subscriptionPlan.update.mockImplementation(async ({ data }) => ({ ...row, ...data }));
  for (const model of [tx.verificationPurchase, tx.creatorMembership, tx.cryptoPayment, tx.verificationBadge]) model.count.mockResolvedValue(0);
});

test('BLUE selection is persisted; mismatched name and badge type are rejected', async () => {
  await expect(saveAdminBadgePlan(input, actor)).resolves.toMatchObject({ badgeType: 'BLUE', isActive: true });
  expect(tx.subscriptionPlan.create).toHaveBeenCalledWith({ data: expect.objectContaining({ badgeType: 'BLUE', catalogManaged: true }) });
  await expect(saveAdminBadgePlan({ ...input, badgeType: 'GOLD' }, actor)).rejects.toThrow('matching');
  expect(tx.subscriptionPlan.create).toHaveBeenCalledTimes(1);
});

test('valid unused plans can edit terms under a row lock and audit the change', async () => {
  await expect(saveAdminBadgePlan({ ...input, id: 'blue', price: 8 }, actor)).resolves.toMatchObject({ price: 8 });
  expect(tx.$queryRaw).toHaveBeenCalled();
  expect(appendAuditLog).toHaveBeenCalledWith(tx, expect.objectContaining({ action: 'VERIFICATION_PLAN_UPDATED', userId: 'admin' }));
});

test('any purchase history protects economic terms', async () => {
  tx.verificationPurchase.count.mockResolvedValue(1);
  await expect(saveAdminBadgePlan({ ...input, id: 'blue', price: 8 }, actor)).rejects.toThrow('history');
  expect(tx.subscriptionPlan.update).not.toHaveBeenCalled();
});

test('disable, re-enable and archive only change availability, never delete a referenced row', async () => {
  expect(await setAdminBadgePlanActive('blue', false, actor)).toMatchObject({ isActive: false });
  expect(await setAdminBadgePlanActive('blue', true, actor)).toMatchObject({ isActive: true });
  expect(await archiveAdminBadgePlan('blue', actor)).toEqual({ id: 'blue', deleted: true });
  expect(tx.subscriptionPlan.update).toHaveBeenLastCalledWith({ where: { id: 'blue' }, data: { isActive: false, archivedAt: expect.any(Date) } });
  expect(tx.subscriptionPlan.delete).not.toHaveBeenCalled();
});

test('legacy malformed and disabled rows are seen by admins but never offered for checkout', async () => {
  const legacy = { ...row, name: 'Blue Verified', badgeType: 'GOLD', catalogManaged: false };
  const disabled = { ...row, isActive: false };
  (prisma.subscriptionPlan.findMany as jest.Mock).mockResolvedValue([legacy, disabled]);
  const result = await listAdminBadgePlans();
  expect(result).toMatchObject([{ needsReview: true, isActive: false }, { needsReview: false, isActive: false }]);
  expect(toBadgePurchasePlan(legacy as any)).toBeNull();
  expect(toBadgePurchasePlan(disabled as any)).toBeNull();
  expect(toBadgePurchasePlan({ ...row, archivedAt: new Date() } as any)).toBeNull();
  tx.subscriptionPlan.findUnique.mockResolvedValue(legacy);
  await expect(setAdminBadgePlanActive('blue', true, actor)).rejects.toThrow('Review');
});

test('rejects malformed price, duration and missing explicit badge type', async () => {
  for (const invalid of [{ price: 0 }, { price: 1.001 }, { durationMonths: 1.5 }, { badgeType: undefined }]) {
    await expect(saveAdminBadgePlan({ ...input, ...invalid }, actor)).rejects.toThrow();
  }
  expect(prisma.$transaction).not.toHaveBeenCalled();
});
