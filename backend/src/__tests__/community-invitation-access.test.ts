jest.mock('../prisma', () => ({ prisma: {
  group: { findUnique: jest.fn() },
  channel: { findUnique: jest.fn() },
  conversation: { findUnique: jest.fn() },
  groupMember: { findUnique: jest.fn() },
  channelMember: { findUnique: jest.fn() },
} }));
jest.mock('../services', () => ({ communityService: {} }));
jest.mock('../utils/app-origin', () => ({ requireAppOrigin: jest.fn(() => 'https://vanta.example') }));

import { prisma } from '../prisma';
import { getDiscoverCommunityById } from '../controllers/community.controller';

const db = prisma as any;
const owner = { id: 'owner', username: 'owner', verified: true };
const entity = { id: 'community', name: 'Community', owner, conversationId: 'conversation', _count: { members: 1, messages: 0 } };

describe.each(['group', 'channel'] as const)('community invitation: %s', (kind) => {
  beforeEach(() => {
    jest.resetAllMocks();
    db.group.findUnique.mockResolvedValue(null);
    db.channel.findUnique.mockResolvedValue(null);
    db[kind].findUnique.mockResolvedValue(entity);
    db.conversation.findUnique.mockResolvedValue({ visibility: 'PRIVATE' });
    db[kind + 'Member'].findUnique.mockResolvedValue(null);
  });

  async function request(includeQr = false) {
    const res = { status: jest.fn(), json: jest.fn(), setHeader: jest.fn() };
    res.status.mockReturnValue(res);
    await getDiscoverCommunityById({ params: { id: entity.id }, user: { userId: 'viewer' }, query: includeQr ? { includeQr: '1' } : {} } as any, res as any);
    return res;
  }

  it('does not reveal private metadata to outsiders', async () => {
    const res = await request();
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: 'Community not found' });
  });

  it('routes existing private members without issuing public sharing credentials', async () => {
    db[kind + 'Member'].findUnique.mockResolvedValue({ id: 'membership' });
    const res = await request();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ joined: true, isPrivate: true, conversationId: 'conversation' }));
    expect(res.json.mock.calls[0][0]).not.toHaveProperty('shareUrl');
    expect((await request(true)).status).toHaveBeenCalledWith(404);
  });

  it('hides conversation routing and expired badges from public nonmembers', async () => {
    db.conversation.findUnique.mockResolvedValue({ visibility: 'PUBLIC' });
    db[kind].findUnique.mockResolvedValue({ ...entity, owner: { ...owner, verificationBadge: { badgeType: 'BLUE', status: 'ACTIVE', expiresAt: new Date(0) } } });
    const res = await request();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ joined: false, isPrivate: false, conversationId: null, owner: expect.objectContaining({ verified: false, verificationType: null }) }));
  });

  it('returns only the eligible creator badge tier', async () => {
    db.conversation.findUnique.mockResolvedValue({ visibility: 'PUBLIC' });
    db[kind].findUnique.mockResolvedValue({ ...entity, owner: { ...owner, verificationBadge: { badgeType: 'BLUE', status: 'ACTIVE', expiresAt: null } } });
    const res = await request();
    expect(res.json.mock.calls[0][0].owner).toEqual(expect.objectContaining({ verified: true, verificationType: 'BLUE' }));
    expect(res.json.mock.calls[0][0].owner).not.toHaveProperty('verificationBadge');
  });
});
