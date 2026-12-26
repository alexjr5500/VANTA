import type { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { BADGE_USER_SELECT, enrichPublicUser } from './public-verification';

const limit = 30;

function visibleTo(ids: string[]): Prisma.UserWhereInput {
  return {
    status: 'ACTIVE',
    blockedBy: { none: { userId: { in: ids } } },
    blockedUsers: { none: { targetId: { in: ids } } },
  };
}

export async function profileConnections(viewer: string, username: string, tab: string, cursor?: string, search = '') {
  const owner = await prisma.user.findFirst({
    where: { username, ...visibleTo([viewer]) },
    select: {
      id: true, fullName: true, username: true,
      userSettings: { select: { privacyProfile: true, accountType: true } },
      followers: { where: { followerId: viewer }, select: { id: true }, take: 1 },
      _count: { select: { followers: true, following: true } },
    },
  });
  if (!owner) return null;
  const own = owner.id === viewer;
  if (!own && (owner.userSettings?.privacyProfile === 'private' || owner.userSettings?.accountType === 'PRIVATE') && !owner.followers.length) return null;
  const now = new Date();
  const active = { status: 'ACTIVE', currentPeriodStart: { lte: now }, currentPeriodEnd: { gt: now } };
  const follower = { following: { some: { followingId: owner.id } } };
  const where: Prisma.UserWhereInput = visibleTo([viewer, owner.id]);
  switch (tab) {
    case 'verified':
      Object.assign(where, follower);
      where.OR = [
        { verified: true, verificationBadge: null },
        { verificationBadge: { is: { status: 'ACTIVE', OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } } },
      ];
      break;
    case 'known':
      Object.assign(where, follower);
      where.followers = { some: { followerId: viewer } };
      break;
    case 'followers': Object.assign(where, follower); break;
    case 'following': where.followers = { some: { followerId: owner.id } }; break;
    case 'subscribers':
      if (!own) return null;
      where.subscriberSubscriptions = { some: { ...active, creatorId: viewer } };
      break;
    case 'subscriptions':
      if (!own) return null;
      where.creatorSubscriptions = { some: { ...active, subscriberId: viewer } };
      break;
    default: return null;
  }
  if (cursor) where.id = { lt: cursor };
  if (search) where.AND = [{ OR: [
    { username: { contains: search, mode: 'insensitive' } },
    { fullName: { contains: search, mode: 'insensitive' } },
  ] }];
  const rows = await prisma.user.findMany({
    where, orderBy: { id: 'desc' }, take: limit + 1,
    select: {
      id: true, username: true, fullName: true, avatar: true, bio: true, verified: true, ...BADGE_USER_SELECT,
      profile: { select: { avatarUrl: true, bio: true } },
      userSettings: { select: { privacyProfile: true, accountType: true } },
      followers: { where: { followerId: viewer }, select: { id: true }, take: 1 },
      following: { where: { followingId: viewer }, select: { id: true }, take: 1 },
    },
  });
  return {
    name: owner.fullName || owner.username, counts: owner._count,
    items: rows.slice(0, limit).map(({ followers, following, profile, userSettings, ...user }) => {
      const restricted = userSettings?.privacyProfile === 'private' || userSettings?.accountType === 'PRIVATE';
      return {
        ...enrichPublicUser(user), avatarUrl: profile?.avatarUrl || user.avatar,
        bio: restricted && !followers.length && user.id !== viewer ? null : profile?.bio || user.bio,
        followsYou: Boolean(following.length), isFollowing: Boolean(followers.length),
      };
    }),
    nextCursor: rows.length > limit ? rows[limit - 1].id : null,
  };
}
