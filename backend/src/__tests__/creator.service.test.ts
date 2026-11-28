import { creatorService } from '../services/creator.service';
import { prisma } from '../prisma';
jest.mock('../prisma', () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    post: { aggregate: jest.fn(), findMany: jest.fn() },
    video: { aggregate: jest.fn(), findMany: jest.fn() },
    postLike: { count: jest.fn() }, videoLike: { count: jest.fn() },
    postComment: { count: jest.fn() }, videoComment: { count: jest.fn() },
    postSave: { count: jest.fn() }, videoSave: { count: jest.fn() },
    reelShare: { count: jest.fn() }, liveStream: { count: jest.fn() },
    giftTransaction: { aggregate: jest.fn() },
  },
}));
const mock = (fn: unknown) => fn as jest.Mock;
const postWhere = { authorId: 'owner', moderationRemovedAt: null };
const reelWhere = { creatorId: 'owner', moderationRemovedAt: null, publishStatus: 'PUBLISHED', videoUrl: { not: null } };
beforeEach(() => {
  jest.resetAllMocks();
  mock(prisma.user.findUnique).mockResolvedValue({ username: 'creator', verified: false, role: 'USER', coins: 0, wallet: { coinBalance: 42 }, _count: { followers: 10, following: 2 } });
  mock(prisma.post.aggregate).mockResolvedValue({ _count: { _all: 5 }, _sum: { views: 20, shareCount: 2 } });
  mock(prisma.video.aggregate).mockResolvedValue({ _count: { _all: 4 }, _sum: { views: 80 } });
  for (const fn of [prisma.postLike.count, prisma.videoLike.count, prisma.postComment.count, prisma.videoComment.count, prisma.postSave.count, prisma.videoSave.count, prisma.reelShare.count, prisma.liveStream.count]) mock(fn).mockResolvedValue(3);
  mock(prisma.giftTransaction.aggregate).mockResolvedValueOnce({ _count: { _all: 8 }, _sum: { quantity: 12, amount: 75 } }).mockResolvedValueOnce({ _sum: { quantity: 6, amount: 50 } });
});
test('includes both published content types, preserves coin balance and distinguishes gift units', async () => {
  expect(await creatorService.getCreatorStats('owner')).toMatchObject({ totalPosts: 5, totalReels: 4, totalViews: 100, totalLikes: 6, totalComments: 6, totalSaves: 6, totalShares: 5, giftsReceived: 12, giftTransactions: 8, giftCoinValue: 75, liveGiftsReceived: 6, liveGiftCoinValue: 50, coins: 42 });
  expect(prisma.post.aggregate).toHaveBeenCalledWith(expect.objectContaining({ where: postWhere }));
  expect(prisma.video.aggregate).toHaveBeenCalledWith(expect.objectContaining({ where: reelWhere }));
  expect(prisma.videoComment.count).toHaveBeenCalledWith({ where: { video: reelWhere, moderationRemovedAt: null } });
  expect(prisma.postComment.count).toHaveBeenCalledWith({ where: { post: postWhere, moderationRemovedAt: null } });
  expect(prisma.giftTransaction.aggregate).toHaveBeenCalledWith(expect.objectContaining({ where: { receiverId: 'owner', status: 'COMPLETED', streamId: { not: null } } }));
});
test('merges posts and reels by date with one shared limit and filtered comment counts', async () => {
  const counts = { likes: 2, comments: 1, saves: 3, shares: 4 };
  mock(prisma.post.findMany).mockResolvedValue([{ id: 'p', content: 'Post', mediaUrl: null, views: 5, shareCount: 1, createdAt: new Date('2026-01-01'), _count: counts }]);
  mock(prisma.video.findMany).mockResolvedValue([{ id: 'r', title: 'Reel', videoUrl: '/r.mp4', views: 9, createdAt: new Date('2026-02-01'), _count: counts }]);
  expect(await creatorService.getCreatorContent('owner', 1)).toEqual([expect.objectContaining({ id: 'r', type: 'reel', shares: 4, comments: 1 })]);
  expect(prisma.post.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: postWhere, take: 1 }));
  expect(prisma.video.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: reelWhere, take: 1 }));
});
test('does not report zero engagement or empty content after a failed query', async () => {
  mock(prisma.videoLike.count).mockRejectedValue(new Error('unavailable'));
  await expect(creatorService.getCreatorStats('owner')).rejects.toThrow('unavailable');
  mock(prisma.post.findMany).mockResolvedValue([]);
  mock(prisma.video.findMany).mockRejectedValue(new Error('unavailable'));
  await expect(creatorService.getCreatorContent('owner')).rejects.toThrow('unavailable');
});
