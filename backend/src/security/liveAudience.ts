import { prisma } from '../prisma';
import type { Prisma } from '@prisma/client';

/** Shared fresh audience authorization for direct media, chat and gift ingress. */
export async function assertLiveAudience(stream: { hostId: string; bannedUsers?: string | null }, userId?: string, db: Pick<Prisma.TransactionClient, 'userSettings' | 'follow'> = prisma) {
  if (userId) {
    let banned: unknown = [];
    if (stream.bannedUsers) {
      try { banned = JSON.parse(stream.bannedUsers); } catch { throw new Error('Stream access unavailable'); }
      if (!Array.isArray(banned)) throw new Error('Stream access unavailable');
    }
    if (Array.isArray(banned) && banned.includes(userId)) throw new Error('You are banned from this stream');
  }
  if (userId === stream.hostId) return;
  const [settings, follows] = await Promise.all([
    db.userSettings.findMany({ where: { userId: { in: [stream.hostId] } }, select: { userId: true, liveStreamVisibility: true, privacyLiveStream: true } }),
    userId ? db.follow.findMany({ where: { followerId: userId, followingId: { in: [stream.hostId] } }, select: { followingId: true } }) : [],
  ]);
  const modes = settings.flatMap(s => [s.liveStreamVisibility, s.privacyLiveStream]).filter(Boolean).map(s => String(s).toLowerCase());
  if (modes.some(s => ['nobody', 'noone', 'none'].includes(s)) ||
      (modes.some(s => ['followers', 'following'].includes(s)) && !follows.some(f => f.followingId === stream.hostId))) {
    throw new Error('Stream not found');
  }
}

export async function requireActiveLiveAudience(streamId: string, userId: string) {
  const stream = await prisma.liveStream.findUnique({
    where: { id: streamId, moderationRemovedAt: null },
    select: { id: true, hostId: true, active: true, status: true, bannedUsers: true, allowGifts: true },
  });
  if (!stream?.active || stream.status !== 'LIVE') throw new Error('Stream is not live');
  await assertLiveAudience(stream, userId);
  return stream;
}
