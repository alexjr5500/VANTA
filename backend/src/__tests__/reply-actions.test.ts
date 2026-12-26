import { profileReplies, replyAction } from '../controllers/reply-actions.controller';
import { prisma } from '../prisma';

jest.mock('../services/feed.service', () => ({ COMMENT_USER: {}, formatComment: (c: unknown) => c }));
jest.mock('../services/sensitive-content.service', () => ({
  hideSensitiveForViewer: async () => true, sensitiveFilter: () => ({ sensitiveContent: false }),
}));
jest.mock('../prisma', () => ({ prisma: {
  blockedUser: { findMany: jest.fn().mockResolvedValue([{ userId: 'blocked', targetId: 'me' }]) },
  postComment: { findFirst: jest.fn().mockResolvedValue({ id: 'r' }) },
  replyAction: {
    createMany: jest.fn(), deleteMany: jest.fn(), findMany: jest.fn().mockResolvedValue([]),
    groupBy: jest.fn().mockResolvedValue([{ commentId: 'r', kind: 'view', _count: { _all: 2 } }]),
  },
} }));

function response() {
  return { setHeader: jest.fn(), sendStatus: jest.fn(), json: jest.fn(), status: jest.fn().mockReturnThis() } as any;
}
const request = (action: string, method = 'PUT') => ({
  method, user: { userId: 'me' }, params: { action, owner: 'someone', id: 'post', commentId: 'r' }, query: {},
} as any);

beforeEach(() => { jest.clearAllMocks(); });

test('bookmarks are private and blocked profiles are unavailable', async () => {
  const res = response();
  await profileReplies(request('save', 'GET'), res);
  const blocked = request('repost', 'GET');
  blocked.params.owner = 'blocked';
  await profileReplies(blocked, res);
  expect(res.sendStatus).toHaveBeenCalledTimes(2);
  expect(res.sendStatus).toHaveBeenCalledWith(404);
  expect(prisma.replyAction.findMany).not.toHaveBeenCalled();
});

test('unavailable replies cannot receive actions', async () => {
  (prisma.postComment.findFirst as jest.Mock).mockResolvedValueOnce(null);
  const res = response();
  await replyAction(request('repost'), res);
  expect(prisma.postComment.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ id: 'r', postId: 'post', moderationRemovedAt: null, userId: { notIn: ['blocked'] } }),
  }));
  expect(res.sendStatus).toHaveBeenCalledWith(404);
  expect(prisma.replyAction.createMany).not.toHaveBeenCalled();
});

test('views use the authenticated account, deduplicate and expose only totals', async () => {
  const res = response();
  await replyAction(request('view'), res);
  expect(prisma.replyAction.createMany).toHaveBeenCalledWith({
    data: [{ commentId: 'r', kind: 'view', userId: 'me' }], skipDuplicates: true,
  });
  expect(res.json).toHaveBeenCalledWith({ views: 2, reposts: 0, saved: false, reposted: false });
  await replyAction(request('view', 'DELETE'), res);
  expect(res.sendStatus).toHaveBeenCalledWith(400);
  expect(prisma.replyAction.deleteMany).not.toHaveBeenCalled();
});
