import { GiftService } from '../services/gift.service';
import { prisma } from '../prisma';

jest.mock('../prisma', () => ({
  prisma: {
    gift: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      upsert: jest.fn(),
      updateMany: jest.fn(),
    },
    giftTransaction: {
      count: jest.fn(),
      create: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
    },
    video: {
      findUnique: jest.fn(),
    },
    liveStream: { findUnique: jest.fn() },
    userSettings: { findMany: jest.fn() },
    follow: { findMany: jest.fn() },
    creatorDailyAnalytics: {
      upsert: jest.fn(),
    },
    analyticsEvent: {
      create: jest.fn(),
    },
    wallet: {
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
    },
    $transaction: jest.fn(),
  },
}));

jest.mock('../services/wallet.service', () => ({
  walletService: {
    deductCoins: jest.fn(),
    ensureWallet: jest.fn().mockResolvedValue({ id: 'wallet1', isFrozen: false, coinBalance: 100 }),
  },
}));

jest.mock('../services/notification.service', () => ({
  notificationService: {
    createNotification: jest.fn().mockResolvedValue({}),
  },
}));

const giftService = new GiftService();

describe('GiftService', () => {
  const mockGift = { id: 'gift1', slug: 'rose', name: 'Rose', price: 10, image: 'rose.png', category: 'flowers', isActive: true };
  const mockTransaction = {
    id: 'tx1',
    senderId: 'user1',
    receiverId: 'user2',
    giftId: 'gift1',
    amount: 10,
    createdAt: new Date(),
  };

  beforeEach(() => jest.clearAllMocks());

  describe('listGifts', () => {
    test('should return all gifts', async () => {
      (prisma.gift.count as jest.Mock).mockResolvedValue(1);
      (prisma.gift.findMany as jest.Mock).mockResolvedValue([mockGift]);
      const result = await giftService.listGifts();
      expect(result).toHaveLength(1);
      expect(prisma.gift.findMany).toHaveBeenCalledWith(expect.objectContaining({where: expect.objectContaining({isActive: true, retiredAt: null})}));
      expect(prisma.gift.upsert).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  test('refuses admin changes to permanently retired gifts', async () => {
    (prisma.gift.findUnique as jest.Mock).mockResolvedValue({ retiredAt: new Date() });
    await expect(giftService.updateGift('old-gift', { isActive: true })).rejects.toThrow('Retired gifts');
  });

  describe('sendGift', () => {
    test('rejects gifts from banned live viewers before wallet mutation', async () => {
      (prisma.gift.findUnique as jest.Mock).mockResolvedValue(mockGift);
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue({ hostId: 'user2', active: true, status: 'LIVE', allowGifts: true, bannedUsers: '["user1"]' });
      await expect(giftService.sendGift('user1', 'user2', 'gift1', 'stream1')).rejects.toThrow('banned');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
    test('rejects gifts from viewers outside the live audience before wallet mutation', async () => {
      (prisma.gift.findUnique as jest.Mock).mockResolvedValue(mockGift);
      (prisma.liveStream.findUnique as jest.Mock).mockResolvedValue({ hostId: 'user2', active: true, status: 'LIVE', allowGifts: true });
      (prisma.userSettings.findMany as jest.Mock).mockResolvedValue([{ userId: 'user2', privacyLiveStream: 'followers' }]);
      (prisma.follow.findMany as jest.Mock).mockResolvedValue([]);
      await expect(giftService.sendGift('user1', 'user2', 'gift1', 'stream1')).rejects.toThrow('Stream not found');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
    test.each([undefined, 5, 20])('rejects missing or stale confirmed unit price %s before wallet mutation', async (expectedPrice) => {
      (prisma.gift.findUnique as jest.Mock).mockResolvedValue(mockGift);
      await expect(giftService.sendGift('user1', 'user2', 'gift1', undefined, { expectedPrice, requireExpectedPrice: true })).rejects.toThrow('Gift price has changed');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    test('should send gift successfully and update balances', async () => {
      (prisma.gift.findUnique as jest.Mock).mockResolvedValue(mockGift);
      (prisma.giftTransaction.create as jest.Mock).mockResolvedValue(mockTransaction);
      (prisma.wallet.update as jest.Mock).mockResolvedValue({});
      (prisma.user.findUnique as jest.Mock)
        .mockResolvedValueOnce({ id: 'user1', username: 'sender', fullName: null })
        .mockResolvedValueOnce({ id: 'user2', username: 'receiver', fullName: null });
      (prisma.$transaction as jest.Mock).mockImplementation(async (callback: any) => callback({
        wallet: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'wallet1', coinBalance: 90, lockedCoins: 0 }),
          update: jest.fn().mockResolvedValue({ id: 'wallet2', earningsBalance: 7 }),
        },
        giftTransaction: {
          create: jest.fn().mockResolvedValue(mockTransaction),
        },
        walletTransaction: {
          create: jest.fn().mockResolvedValue({}),
        },
        creatorDailyAnalytics: {
          upsert: jest.fn().mockResolvedValue({}),
        },
        analyticsEvent: {
          create: jest.fn().mockResolvedValue({}),
        },
      }));

      const result = await giftService.sendGift('user1', 'user2', 'gift1');
      expect(result).toEqual(expect.objectContaining({
        transaction: mockTransaction,
        remainingBalance: 90,
        amount: 10,
        quantity: 1,
        gift: mockGift,
      }));
    });

    test('should throw for non-existent gift', async () => {
      (prisma.gift.findUnique as jest.Mock).mockResolvedValue(null);
      await expect(giftService.sendGift('user1', 'user2', 'nonexistent')).rejects.toThrow('Gift not found');
    });

    test('should reject a gift when available coins are insufficient', async () => {
      (prisma.gift.findUnique as jest.Mock).mockResolvedValue(mockGift);
      const { walletService } = jest.requireMock('../services/wallet.service');
      walletService.ensureWallet
        .mockResolvedValueOnce({ id: 'wallet1', isFrozen: false, coinBalance: 9, lockedCoins: 0 })
        .mockResolvedValueOnce({ id: 'wallet2', isFrozen: false, coinBalance: 0, lockedCoins: 0 });

      await expect(giftService.sendGift('user1', 'user2', 'gift1')).rejects.toThrow('Insufficient coins');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    test('should reject sending a gift to yourself', async () => {
      (prisma.gift.findUnique as jest.Mock).mockResolvedValue(mockGift);
      await expect(giftService.sendGift('user1', 'user1', 'gift1')).rejects.toThrow('Cannot send a gift to yourself');
    });

    test('should replay an idempotent request without charging again after the gift is archived', async () => {
      (prisma.giftTransaction.findUnique as jest.Mock).mockResolvedValue({
        ...mockTransaction, requestId: 'gift_request_123456', quantity: 1,
        streamId: null, message: null, isAnon: false,
      });
      (prisma.gift.findUnique as jest.Mock).mockResolvedValue({ ...mockGift, isActive: false });
      const { walletService } = jest.requireMock('../services/wallet.service');
      walletService.ensureWallet.mockResolvedValue({ id: 'wallet1', isFrozen: false, coinBalance: 90, lockedCoins: 0 });

      const result = await giftService.sendGift('user1', 'user2', 'gift1', undefined, { requestId: 'gift_request_123456' });

      expect(result).toEqual(expect.objectContaining({ replayed: true, remainingBalance: 90 }));
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    test('should reject reuse of an idempotency key with a different quantity or stream', async () => {
      (prisma.giftTransaction.findUnique as jest.Mock).mockResolvedValue({
        ...mockTransaction, requestId: 'gift_request_123456', quantity: 2,
        streamId: 'stream-original', message: null, isAnon: false,
      });

      await expect(giftService.sendGift('user1', 'user2', 'gift1', 'stream-other', {
        requestId: 'gift_request_123456', quantity: 1,
      })).rejects.toThrow('Gift request key is already in use');
      expect(prisma.gift.findUnique).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    test('should reject invalid quantities instead of silently clamping them', async () => {
      await expect(giftService.sendGift('user1', 'user2', 'gift1', undefined, { quantity: 100 }))
        .rejects.toThrow('quantity must be an integer between 1 and 99');
      expect(prisma.gift.findUnique).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    test('should persist the target Reel and requested gift quantity', async () => {
      (prisma.gift.findUnique as jest.Mock).mockResolvedValue(mockGift);
      (prisma.giftTransaction.findUnique as jest.Mock).mockResolvedValue(null);
      (prisma.video.findUnique as jest.Mock).mockResolvedValue({ creatorId: 'user2' });
      (prisma.user.findUnique as jest.Mock)
        .mockResolvedValueOnce({ id: 'user1', username: 'sender', fullName: null })
        .mockResolvedValueOnce({ id: 'user2', username: 'receiver', fullName: null });

      const persistedTransaction = { ...mockTransaction, videoId: 'reel1', quantity: 5 };
      const createTransaction = jest.fn().mockResolvedValue(persistedTransaction);
      (prisma.$transaction as jest.Mock).mockImplementation(async (callback: any) => callback({
        wallet: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'wallet1', coinBalance: 100, lockedCoins: 0 }),
          update: jest.fn().mockResolvedValue({ id: 'wallet2', coinBalance: 7, earningsBalance: 0.02 }),
        },
        giftTransaction: { create: createTransaction },
        walletTransaction: { create: jest.fn().mockResolvedValue({}) },
        creatorDailyAnalytics: { upsert: jest.fn().mockResolvedValue({}) },
        analyticsEvent: { create: jest.fn().mockResolvedValue({}) },
      }));

      const result = await giftService.sendGift('user1', 'user2', 'gift1', undefined, {
        quantity: 5,
        videoId: 'reel1',
        requestId: 'gift_reel_123456',
      });

      expect(prisma.video.findUnique).toHaveBeenCalledWith({
        where: { id: 'reel1', publishStatus: 'PUBLISHED', moderationRemovedAt: null },
        select: { creatorId: true },
      });
      expect(createTransaction).toHaveBeenCalledWith({
        data: expect.objectContaining({ videoId: 'reel1', quantity: 5 }),
      });
      expect(result).toEqual(expect.objectContaining({ quantity: 5, transaction: persistedTransaction }));
    });
  });

  describe('getGiftHistory', () => {
    test('should return transaction history', async () => {
      (prisma.giftTransaction.findMany as jest.Mock).mockResolvedValue([mockTransaction]);
      const result = await giftService.getGiftHistory('user1');
      expect(result).toHaveLength(1);
    });
  });
});