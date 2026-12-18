import { feedService } from '../services/feed.service';
import { prisma } from '../prisma';

jest.mock('../prisma', () => ({ prisma: {
  postRepost: { groupBy: jest.fn(), findMany: jest.fn() },
  reelRepost: { groupBy: jest.fn(), findMany: jest.fn() },
  giftTransaction: { groupBy: jest.fn(), findMany: jest.fn() },
} }));
jest.mock('../security/auditLog', () => ({ appendAuditLog: jest.fn() }));
jest.mock('../services/cache.service', () => ({ cacheService: {}, CACHE_KEYS: {}, CACHE_TTL: {} }));
jest.mock('../services/monitoring.service', () => ({ dbPerformanceTracker: {} }));
jest.mock('../services/social-events.service', () => ({ emitSocialEvent: jest.fn() }));
jest.mock('../services/notification.service', () => ({ notificationService: {} }));

describe('fresh Home feed repost state', () => {
  afterEach(() => jest.restoreAllMocks());
  it('uses actual post repost counts instead of shareCount, including post-only pages', async () => {
    jest.spyOn(feedService as any, 'getHomeFeedCached').mockResolvedValue({
      items: [{ id: 'post-1', type: 'post', shares: 6 }, { id: 'post-2', type: 'post', shares: 8 }],
    });
    (prisma.postRepost.groupBy as jest.Mock).mockResolvedValue([{ postId: 'post-1', _count: { _all: 2 } }]);
    (prisma.postRepost.findMany as jest.Mock).mockResolvedValue([{ postId: 'post-1' }]);
    const feed = await feedService.getHomeFeed('viewer');
    expect(feed.items).toEqual([
      { id: 'post-1', type: 'post', shares: 6, reposts: 2, isReposted: true },
      { id: 'post-2', type: 'post', shares: 8, reposts: 0, isReposted: false },
    ]);
    expect(prisma.postRepost.findMany).toHaveBeenCalledWith({ where: { userId: 'viewer', postId: { in: ['post-1', 'post-2'] } }, select: { postId: true } });
    expect(prisma.reelRepost.groupBy).not.toHaveBeenCalled();
  });
});
