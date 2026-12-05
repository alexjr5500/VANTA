import { prisma } from '../prisma';
import { liveKitService } from './livekit.service';
import { cacheService, CACHE_KEYS } from './cache.service';

const roomWhere = { liveKitRoom: { not: null }, moderationRemovedAt: null, status: { in: ['LIVE', 'STARTING'] } } as const;
const roomSelect = { id: true, hostId: true, liveKitRoom: true, startedAt: true, duration: true } as const;
type Room = { id: string; hostId: string; liveKitRoom: string | null; startedAt: Date | null; duration: number | null };
type MediaParticipant = { identity: string; permission?: { canPublish?: boolean; canPublishData?: boolean } };

// Hidden, subscribe-only viewers are allowed; publishing media or data is not.
export function mustEvictSuspendedParticipant(participant: MediaParticipant): boolean {
  return !participant.permission || participant.permission.canPublish === true || participant.permission.canPublishData === true;
}

async function closeSuspendedHost(room: Room) {
  if (!room.liveKitRoom) return;
  // Provider failure must not silently count as successful termination.
  if (liveKitService.supportsCloudTokenRevocation()) await liveKitService.removeParticipantStrict(room.liveKitRoom, room.hostId);
  await liveKitService.closeRoomStrict(room.liveKitRoom);
  const now = new Date();
  await prisma.liveStream.updateMany({
    where: { id: room.id, status: { in: ['LIVE', 'STARTING'] }, host: { status: 'SUSPENDED' } },
    data: { active: false, status: 'SUSPENDED', endedAt: now, duration: room.startedAt ? Math.floor((now.getTime() - room.startedAt.getTime()) / 1000) : room.duration },
  });
  await Promise.all([cacheService.del(CACHE_KEYS.LIVE_STREAMS), cacheService.del(CACHE_KEYS.LIVE_STREAM(room.id))]);
}

async function enforceRoom(room: Room, onlyUser?: string) {
  if (!room.liveKitRoom) return;
  if (!onlyUser || room.hostId === onlyUser) {
    const host = await prisma.user.findUnique({ where: { id: room.hostId }, select: { status: true } });
    if (host?.status === 'SUSPENDED') { await closeSuspendedHost(room); return; }
  }
  // A participant may have already disconnected while retaining an older token.
  // Cloud supports explicit revocation by identity even when they are absent.
  if (onlyUser && liveKitService.supportsCloudTokenRevocation()) {
    const account = await prisma.user.findUnique({ where: { id: onlyUser }, select: { status: true } });
    if (account?.status === 'SUSPENDED') await liveKitService.removeParticipantStrict(room.liveKitRoom, onlyUser);
    return;
  }
  const participants = await liveKitService.listParticipantsStrict(room.liveKitRoom);
  const unsafe = participants.filter(p => (!onlyUser || p.identity === onlyUser) && mustEvictSuspendedParticipant(p));
  if (!unsafe.length) return;
  const restricted = await prisma.user.findMany({ where: { id: { in: unsafe.map(p => p.identity) }, status: 'SUSPENDED' }, select: { id: true } });
  for (const account of restricted) {
    await liveKitService.removeParticipantStrict(room.liveKitRoom, account.id);
  }
}

// Immediate best-effort eviction after moderation; a failed provider call is
// retried by the periodic sweep, not reported as a successful provider result.
export async function revokeSuspendedLiveAccess(userId: string) {
  try {
    let cursor: string | undefined;
    do {
      const rooms = await prisma.liveStream.findMany({
        where: { ...roomWhere, status: { in: ['LIVE', 'STARTING'] } },
        select: roomSelect, orderBy: { id: 'asc' }, take: 50,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      for (const room of rooms) {
        try { await enforceRoom(room, userId); }
        catch { console.warn('[SuspensionLive] Media eviction needs retry', room.id); }
      }
      cursor = rooms.length === 50 ? rooms[rooms.length - 1].id : undefined;
    } while (cursor);
  } catch { console.warn('[SuspensionLive] Media eviction scan needs retry'); }
}

let cursor: string | undefined;
let running = false;
export async function sweepSuspendedLiveAccess() {
  if (running) return;
  running = true;
  try {
    const rooms = await prisma.liveStream.findMany({
      where: { ...roomWhere, status: { in: ['LIVE', 'STARTING'] } },
      select: roomSelect, orderBy: { id: 'asc' }, take: 50,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    for (const room of rooms) {
      try { await enforceRoom(room); }
      catch { console.warn('[SuspensionLive] Media enforcement needs retry', room.id); }
    }
    cursor = rooms.length === 50 ? rooms[rooms.length - 1].id : undefined;
  } finally { running = false; }
}
