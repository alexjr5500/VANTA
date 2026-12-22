import { describe, expect, jest, test, beforeEach } from '@jest/globals';

jest.mock('../prisma', () => ({
  prisma: {
    user: { findFirst: jest.fn() },
    creatorSubscription: { findFirst: jest.fn() },
    memberUpdate: { findMany: jest.fn(), findUnique: jest.fn(), deleteMany: jest.fn() },
    memberComment: { create: jest.fn() },
    creatorOffer: { upsert: jest.fn() },
  },
}));
jest.mock('../services/verification.service', () => ({ verificationService: { checkCreatorStudioAccess: jest.fn() } }));

import { prisma } from '../prisma';
import { verificationService } from '../services/verification.service';
import { comment, offerInput, paidPeriod, remove, saveOffer, space } from '../services/member-space';

const db = prisma as any;
const plan = { listed: false, description: 'Notes', price: 100 };
beforeEach(() => {
  jest.resetAllMocks();
  db.user.findFirst.mockResolvedValue({ username: 'creator', followers: [], creatorOffer: plan });
  db.creatorSubscription.findFirst.mockResolvedValue(null);
});

describe('subscriber access', () => {
  test('requires a positive integer price and strips unrelated fields', () => {
    for (const price of [-1, 0, 1.5, '100', Infinity, 2147483648]) expect(() => offerInput({ ...plan, price })).toThrow();
    expect(offerInput({ ...plan, creatorId: 'other', isActive: true })).toEqual(plan);
  });
  test('nonmembers receive neither draft terms nor content', async () => {
    expect(await space('guest', 'creator')).toMatchObject({ posts: [], offer: null });
    expect(db.memberUpdate.findMany).not.toHaveBeenCalled();
    db.memberUpdate.findUnique.mockResolvedValue({ creatorId: 'creator' });
    await expect(comment('guest', 'post', 'test')).rejects.toMatchObject({ status: 403 });
    expect(db.memberComment.create).not.toHaveBeenCalled();
  });
  test('access is start inclusive, end exclusive and independent of renewal', async () => {
    const now = new Date();
    expect(paidPeriod(now)).toEqual({ status: 'ACTIVE', currentPeriodStart: { lte: now }, currentPeriodEnd: { gt: now } });
    db.creatorSubscription.findFirst.mockResolvedValue({ autoRenew: false });
    db.memberUpdate.findMany.mockResolvedValue([{ id: 'p' }]);
    expect(await space('fan', 'creator')).toMatchObject({ posts: [{ id: 'p' }] });
    expect(db.creatorSubscription.findFirst.mock.calls[0][0].where).toMatchObject({
      creatorId: 'creator', subscriberId: 'fan', status: 'ACTIVE',
      currentPeriodStart: { lte: expect.any(Date) }, currentPeriodEnd: { gt: expect.any(Date) },
    });
  });
  test('a blocked or unavailable creator cannot be accessed', async () => {
    db.user.findFirst.mockResolvedValue(null);
    await expect(space('fan', 'creator')).rejects.toMatchObject({ status: 404 });
    expect(db.creatorSubscription.findFirst).not.toHaveBeenCalled();
  });
  test('previews require studio access and deletion requires ownership', async () => {
    (verificationService.checkCreatorStudioAccess as any).mockResolvedValue({ allowed: false });
    await expect(saveOffer('guest', plan)).rejects.toMatchObject({ status: 403 });
    expect(db.creatorOffer.upsert).not.toHaveBeenCalled();
    db.memberUpdate.deleteMany.mockResolvedValue({ count: 0 });
    await expect(remove('guest', 'p', 'post')).rejects.toMatchObject({ status: 404 });
    expect(db.memberUpdate.deleteMany).toHaveBeenCalledWith({ where: { creatorId: 'guest', id: 'p' } });
  });
});
