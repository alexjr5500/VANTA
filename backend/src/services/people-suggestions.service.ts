import type { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { BADGE_USER_SELECT, enrichPublicUser } from './public-verification';

const LIMIT = 8;

// Both the recommended account and any account whose follow graph is used
// must be public, active, discoverable and visible to this viewer.
function visibleAccount(viewerId: string): Prisma.UserWhereInput {
  return {
    id: { not: viewerId },
    status: 'ACTIVE',
    blockedUsers: { none: { targetId: viewerId } },
    blockedBy: { none: { userId: viewerId } },
    mutedBy: { none: { userId: viewerId } },
    OR: [
      { userSettings: null },
      { userSettings: { is: {
        accountType: { in: ['PUBLIC', 'CREATOR'] },
        privacyProfile: 'public',
        discoverability: true,
        searchVisibility: true,
        profileSearchVisibility: true,
      } } },
    ],
  };
}

function eligibleAccount(viewerId: string): Prisma.UserWhereInput {
  return {
    ...visibleAccount(viewerId),
    followers: { none: { followerId: viewerId } },
    AND: [{
      OR: [
        { userSettings: null },
        { userSettings: { is: { privacyFollows: 'everyone' } } },
        { userSettings: { is: { privacyFollows: 'followers' } }, following: { some: { followingId: viewerId } } },
      ],
    }],
  };
}

const publicSelect = {
  id: true,
  username: true,
  fullName: true,
  avatar: true,
  verified: true,
  ...BADGE_USER_SELECT,
  profile: { select: { avatarUrl: true } },
} as const;

type PublicRow = Prisma.UserGetPayload<{ select: typeof publicSelect }>;
function serialize(row: PublicRow) {
  const account = enrichPublicUser(row);
  const { id, username, fullName, avatar, verified } = account;
  // Only return the public identity, never internal relationship or settings data.
  return { id, username, fullName, avatar: row.profile?.avatarUrl || avatar, verified,
    verificationType: (account as typeof account & { verificationType?: 'BLUE' | 'GOLD' | null }).verificationType ?? null };
}

export async function getPeopleSuggestions(viewerId: string, fromUsername?: string) {
  const candidate = eligibleAccount(viewerId);
  // Gate the source relationship in the query itself, including when a viewer
  // invokes the endpoint directly without visiting/following the profile.
  const source: Prisma.UserWhereInput = {
    ...visibleAccount(viewerId),
    followers: { some: { followerId: viewerId } },
  };

  if (fromUsername !== undefined) {
    const rows = await prisma.follow.findMany({
      where: { follower: { ...source, username: fromUsername }, following: candidate },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: LIMIT,
      select: { following: { select: publicSelect } },
    });
    return rows.map(row => serialize(row.following));
  }

  // Home: prioritize second-degree connections. A viewer with no connections
  // (or fewer than eight eligible ones) gets recent public accounts as fallback.
  const connected = await prisma.user.findMany({
    where: {
      AND: [candidate, { followers: { some: { follower: source } } }],
    },
    select: publicSelect,
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: LIMIT,
  });
  if (connected.length === LIMIT) return connected.map(serialize);

  const fallback = await prisma.user.findMany({
    where: { ...candidate, id: { notIn: [viewerId, ...connected.map(row => row.id)] } },
    select: publicSelect,
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: LIMIT - connected.length,
  });
  return [...connected, ...fallback].map(serialize);
}
