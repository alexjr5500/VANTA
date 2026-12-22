import { prisma } from '../prisma';
import { feedService } from '../services/feed.service';
import { publishScheduledReplies } from '../services/scheduled-replies';

jest.mock('../prisma', () => ({ prisma: { scheduledReply: {
  deleteMany: jest.fn(), updateMany: jest.fn(), findMany: jest.fn(),
} } }));
jest.mock('../services/feed.service', () => ({ feedService: { commentOnPost: jest.fn() } }));

const row = {
  id: 'pending', userId: 'writer', postId: 'post', parentId: 'parent', content: 'Which day?',
  place: 'Lagos', pollOptions: ['Sat','Sun'], pollHours: 24, attempts: 0,
};
beforeEach(() => {
  jest.clearAllMocks();
  (prisma.scheduledReply.findMany as jest.Mock).mockResolvedValue([row]);
});

test('delivers to the original parent using the transactional claim identifier', async () => {
  await publishScheduledReplies();
  expect(feedService.commentOnPost).toHaveBeenCalledWith('post', 'writer', row.content, 'parent', [], {
    place: 'Lagos', pollOptions: ['Sat','Sun'], pollHours: 24,
  }, 'pending');
  expect(prisma.scheduledReply.findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ attempts: { lt: 3 }, retryAt: { lte: expect.any(Date) } }),
  }));
});

test('bounds retry attempts and continues after one failure', async () => {
  (prisma.scheduledReply.findMany as jest.Mock).mockResolvedValueOnce([row, { ...row, id: 'next' }]);
  (feedService.commentOnPost as jest.Mock).mockRejectedValueOnce(new Error('Unavailable'));
  await publishScheduledReplies();
  expect(feedService.commentOnPost).toHaveBeenCalledTimes(2);
  expect(prisma.scheduledReply.updateMany).toHaveBeenCalledWith({
    where: { id: 'pending', attempts: 0 }, data: { attempts: { increment: 1 }, retryAt: expect.any(Date) },
  });
});
