import { feedService } from '../services/feed.service';
import { prisma } from '../prisma';
import { readPostCursor } from '../services/home-post-cursor';

jest.mock('../prisma', () => {
  const empty = { findMany: jest.fn().mockResolvedValue([]) };
  return { prisma: {
    follow: empty, uploadedFile: empty, communityPost: empty, liveStream: empty, video: empty,
    post: { findMany: jest.fn() },
    postRepost: { ...empty, groupBy: jest.fn().mockResolvedValue([]) },
  } };
});
jest.mock('../security/auditLog', () => ({}));
jest.mock('../services/cache.service', () => ({
  cacheService: { getOrSet: (_: string, load: () => unknown) => load() },
  CACHE_KEYS: { HOME_FEED: () => 'home' }, CACHE_TTL: {},
}));
jest.mock('../services/monitoring.service', () => ({ dbPerformanceTracker: { trackQuery: jest.fn() } }));
jest.mock('../services/social-events.service', () => ({}));
jest.mock('../services/notification.service', () => ({}));
jest.mock('../services/content-language-ranking', () => ({
  viewerContentLanguages: () => [], prioritizeLanguages: (rows: unknown[]) => rows,
}));
jest.mock('../services/sensitive-content.service', () => ({
  hideSensitiveForViewer: () => true, sensitiveFilter: () => ({ sensitiveContent: false }),
}));

it('continues beyond recommendations with tied timestamps, then stops at the last row', async () => {
  const createdAt = new Date('2025-01-01T00:00:00Z');
  const row = (id: string) => ({ id, createdAt, authorId: 'user', author: { id: 'user' } });
  const query = prisma.post.findMany as jest.Mock;
  query.mockResolvedValueOnce([row('p4')]).mockResolvedValueOnce([])
    .mockResolvedValueOnce([row('p3'), row('p2'), row('p1')]).mockResolvedValueOnce([row('p1')]);
  const first = await feedService.getHomeFeed('user', undefined, 2);
  expect(readPostCursor(first.nextCursor)?.exclude).toEqual(['p4']);
  const second = await feedService.getHomeFeed('user', first.nextCursor, 2);
  expect(second.items.map((item: any) => item.id)).toEqual(['p3', 'p2']);
  const last = await feedService.getHomeFeed('user', second.nextCursor, 2);
  expect(last.items.map((item: any) => item.id)).toEqual(['p1']);
  expect(last.nextCursor).toBeUndefined();
  expect(query.mock.calls[3][0]).toMatchObject({
    take: 3, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    where: { moderationRemovedAt: null, sensitiveContent: false, id: { notIn: ['p4'] },
      OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: 'p2' } }] },
  });
});

it('rejects malformed and oversized cursors', () => {
  expect(readPostCursor('posts:garbage')).toBeUndefined();
  expect(readPostCursor('posts:' + 'a'.repeat(5000))).toBeUndefined();
});
