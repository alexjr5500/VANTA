import { getPeopleSuggestions } from '../services/people-suggestions.service';
import { prisma } from '../prisma';

jest.mock('../prisma', () => ({
  prisma: { user: { findMany: jest.fn() }, follow: { findMany: jest.fn() } },
}));

const users = prisma.user.findMany as jest.Mock;
const follows = prisma.follow.findMany as jest.Mock;
const person = (id: string, extra = {}) => ({
  id, username: id, fullName: id, avatar: null, verified: false,
  profile: null, verificationBadge: null, ...extra,
});

const visible = {
  id: { not: 'viewer' }, status: 'ACTIVE',
  blockedUsers: { none: { targetId: 'viewer' } },
  blockedBy: { none: { userId: 'viewer' } },
  mutedBy: { none: { userId: 'viewer' } },
  OR: [
    { userSettings: null },
    { userSettings: { is: { accountType: { in: ['PUBLIC', 'CREATOR'] },
      privacyProfile: 'public', discoverability: true, searchVisibility: true, profileSearchVisibility: true } } },
  ],
};
const eligible = {
  ...visible,
  followers: { none: { followerId: 'viewer' } },
  AND: [{ OR: [
    { userSettings: null },
    { userSettings: { is: { privacyFollows: 'everyone' } } },
    { userSettings: { is: { privacyFollows: 'followers' } }, following: { some: { followingId: 'viewer' } } },
  ] }],
};
const source = { ...visible, followers: { some: { followerId: 'viewer' } } };

describe('People recommendations', () => {
  beforeEach(() => jest.resetAllMocks());

  test('Home prioritizes people followed by eligible accounts the viewer follows, then fills remaining slots', async () => {
    users.mockResolvedValueOnce([person('connected')]).mockResolvedValueOnce([person('new')]);
    expect((await getPeopleSuggestions('viewer')).map(row => row.id)).toEqual(['connected', 'new']);
    expect(users).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: { AND: [eligible, { followers: { some: { follower: source } } }] }, take: 8,
    }));
    expect(users).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: { ...eligible, id: { notIn: ['viewer', 'connected'] } }, take: 7,
    }));
  });

  test('New accounts receive a bounded fallback even with no follow graph', async () => {
    users.mockResolvedValueOnce([]).mockResolvedValueOnce([person('new')]);
    expect(await getPeopleSuggestions('viewer')).toMatchObject([{ id: 'new' }]);
    expect(users).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: { ...eligible, id: { notIn: ['viewer'] } }, take: 8,
    }));
  });

  test('Full second-degree list needs no fallback query', async () => {
    users.mockResolvedValueOnce(Array.from({ length: 8 }, (_, i) => person(String(i))));
    expect(await getPeopleSuggestions('viewer')).toHaveLength(8);
    expect(users).toHaveBeenCalledTimes(1);
  });

  test('Profile limits results to eligible accounts the named, currently followed public profile follows', async () => {
    follows.mockResolvedValueOnce([{ following: person('related') }]);
    expect(await getPeopleSuggestions('viewer', 'alex')).toMatchObject([{ id: 'related' }]);
    expect(follows).toHaveBeenCalledWith(expect.objectContaining({
      where: { follower: { ...source, username: 'alex' }, following: eligible },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 8,
    }));
    expect(users).not.toHaveBeenCalled();
  });

  test('Profile returns no unrelated or fallback accounts if no eligible connections exist', async () => {
    follows.mockResolvedValueOnce([]);
    expect(await getPeopleSuggestions('viewer', 'unfollowed-or-private')).toEqual([]);
    expect(users).not.toHaveBeenCalled();
  });

  test('public response resolves avatar and active badge without leaking private data or badge internals', async () => {
    follows.mockResolvedValueOnce([
      { following: person('paid', { avatar: 'old', profile: { avatarUrl: 'new' }, verificationBadge: { badgeType: 'BLUE', status: 'ACTIVE', expiresAt: null }, email: 'hidden' }) },
      { following: person('expired', { verified: true, verificationBadge: { badgeType: 'GOLD', status: 'ACTIVE', expiresAt: new Date(0) } }) },
    ]);
    const result = await getPeopleSuggestions('viewer', 'alex');
    expect(result).toEqual([
      { id: 'paid', username: 'paid', fullName: 'paid', avatar: 'new', verified: true, verificationType: 'BLUE' },
      { id: 'expired', username: 'expired', fullName: 'expired', avatar: null, verified: false, verificationType: null },
    ]);
  });
});
