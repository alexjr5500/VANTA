import { postService } from '../services/post.service';
import { feedService } from '../services/feed.service';
import { prisma } from '../prisma';
import { emitSocialEvent, emitSocialEventToUser } from '../services/social-events.service';
import { notificationService } from '../services/notification.service';

jest.mock('../prisma', () => {
  const relation = () => ({ createMany: jest.fn(), delete: jest.fn(), count: jest.fn().mockResolvedValue(1) });
  const db = {
    post: { findUnique: jest.fn().mockResolvedValue({ id: 'p', authorId: 'owner' }) },
    user: { findUnique: jest.fn().mockResolvedValue({ username: 'actor' }) },
    postLike: relation(), postSave: relation(), postRepost: relation(),
    interactionEvent: { create: jest.fn() },
    $transaction: (run: (tx: unknown) => unknown) => run(db),
  };
  return { prisma: db };
});
jest.mock('../services/cache.service', () => ({ cacheService: { delPattern: jest.fn(), del: jest.fn() }, CACHE_KEYS: {} }));
jest.mock('../services/social-events.service', () => ({ emitSocialEvent: jest.fn(), emitSocialEventToUser: jest.fn() }));
jest.mock('../services/notification.service', () => ({ notificationService: { notifyLike: jest.fn() } }));
jest.mock('../services/monitoring.service', () => ({ dbPerformanceTracker: {} }));

describe('confirmed action links are additive', () => {
  beforeEach(() => jest.clearAllMocks());
  for (const [table, run, flag] of [
    ['postLike', () => feedService.likePost('p','u',true), 'liked'],
    ['postSave', () => postService.savePost('u','p',true), 'saved'],
    ['postRepost', () => postService.repostPost('p','u',true), 'reposted'],
  ] as const) {
    it('repeating ' + flag + ' never removes or duplicates the action', async () => {
      const relation = prisma[table];
      (relation.createMany as jest.Mock).mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
      for (let i = 0; i < 2; i++) expect(await run()).toMatchObject({ [flag]: true });
      expect(relation.createMany).toHaveBeenCalledWith({ data: [{ userId: 'u', postId: 'p' }], skipDuplicates: true });
      expect(relation.delete).not.toHaveBeenCalled();
      expect(table === 'postSave' ? emitSocialEventToUser : emitSocialEvent).toHaveBeenCalledTimes(1);
      if (table === 'postLike') {
        expect(notificationService.notifyLike).toHaveBeenCalledTimes(1);
        expect(prisma.interactionEvent.create).toHaveBeenCalledTimes(1);
      }
    });
    it('rejects unavailable posts before writing ' + flag, async () => {
      (prisma.post.findUnique as jest.Mock).mockResolvedValueOnce(null);
      await expect(run()).rejects.toThrow('Post not found');
      expect(prisma[table].createMany).not.toHaveBeenCalled();
    });
  }
});
