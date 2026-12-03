import { rankHashtags, composerHashtags, composerMentions } from '../services/composer-suggestions';
import { prisma } from '../prisma';

jest.mock('../prisma', () => ({ prisma: {
  post: { findMany: jest.fn() }, video: { findMany: jest.fn() }, user: { findMany: jest.fn() },
} }));

describe('composer hashtag and mention suggestions', () => {
  beforeEach(() => jest.resetAllMocks());
  it('counts unique hashtags per caption, case insensitively, excluding URL fragments', () => {
    expect(rankHashtags(['#Web3 #WEB3 #Vanta', '#web3 https://example.com/#private', '#vanta'], '', 12))
      .toEqual([{ tag: 'vanta', count: 2 }, { tag: 'web3', count: 2 }]);
  });
  it('filters by prefix and limits results', () => {
    expect(rankHashtags(['#vanta #vantage #other', '#vanta'], 'van', 1)).toEqual([{ tag: 'vanta', count: 2 }]);
    expect(rankHashtags(['#x #'+ 'a'.repeat(31)], '', 12)).toEqual([]);
  });
  it('queries only eligible public published content, excluding blocked accounts', async () => {
    (prisma.post.findMany as jest.Mock).mockResolvedValue([{ content: '#vanta' }]);
    (prisma.video.findMany as jest.Mock).mockResolvedValue([{ title: '#VANTA', description: '#vanta' }]);
    expect(await composerHashtags('viewer', 'van')).toEqual([{ tag: 'vanta', count: 2 }]);
    expect(prisma.post.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
      moderationRemovedAt: null, sensitiveContent: false, author: expect.objectContaining({
        status: 'ACTIVE', blockedUsers: { none: { targetId: 'viewer' } }, blockedBy: { none: { userId: 'viewer' } },
      }),
    }) }));
    expect(prisma.video.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ publishStatus: 'PUBLISHED', videoUrl: { not: null } }) }));
  });
  it('ranks exact and followed accounts first without returning follow records', async () => {
    (prisma.user.findMany as jest.Mock).mockResolvedValue([
      { id: '1', username: 'alice2', followers: [] },
      { id: '2', username: 'alice3', followers: [{ followerId: 'viewer' }] },
      { id: '3', username: 'alice', followers: [] },
    ]);
    const result = await composerMentions('viewer', 'alice');
    expect(result.map(item => item.id)).toEqual(['3', '2', '1']);
    expect(result[1]).toMatchObject({ following: true });
    expect(result[1]).not.toHaveProperty('followers');
  });
});
