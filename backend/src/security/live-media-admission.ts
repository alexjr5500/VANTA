import jwt from 'jsonwebtoken';
import type { PrismaClient } from '@prisma/client';
import { assertLiveAudience } from './liveAudience';

export interface MediaAdmission {
  room: string;
  identity: string;
  publishes: boolean;
  sources: unknown[];
}

/** Validate LiveKit-signed grants, not client-supplied roles or metadata. */
export function verifyMediaAdmission(token: string, key: string, secret: string): MediaAdmission {
  if (!token || token.length > 8192) throw new Error('Invalid media credential');
  const p = jwt.verify(token, secret, { algorithms: ['HS256'], issuer: key }) as jwt.JwtPayload;
  const g = p.video;
  if (!p.sub || typeof p.sub !== 'string' || p.sub.length > 128 ||
      !Number.isFinite(p.exp) || !g || g.roomJoin !== true || typeof g.room !== 'string' ||
      !g.room || g.room.length > 200 || g.canSubscribe !== true ||
      typeof g.canPublish !== 'boolean' || g.roomAdmin || g.roomCreate || g.roomList || g.roomRecord || g.ingressAdmin || p.sip) {
    throw new Error('Invalid media grant');
  }
  return { room: g.room, identity: p.sub, publishes: g.canPublish, sources: Array.isArray(g.canPublishSources) ? g.canPublishSources : [] };
}

/** Authorize against fresh persisted state on every initial connection/reconnect.
 * A demoted guest may later obtain a new subscribe-only credential if eligible.
 * Never treat a removed participant's old publish grant as current authority.
 */
export async function authorizeMediaAdmission(db: PrismaClient, request: MediaAdmission): Promise<void> {
  const stream = await db.liveStream.findUnique({
    where: { liveKitRoom: request.room, moderationRemovedAt: null },
    select: { hostId: true, active: true, status: true, bannedUsers: true, approvedGuests: true, allowGuests: true },
  });
  if (!stream?.active || stream.status !== 'LIVE') throw new Error('Media room unavailable');
  await assertLiveAudience(stream, request.identity, db);
  if (!request.publishes || stream.hostId === request.identity) return;
  let guests: unknown;
  try { guests = JSON.parse(stream.approvedGuests || '[]'); } catch { throw new Error('Invalid stage state'); }
  if (!stream.allowGuests || !Array.isArray(guests) || !guests.includes(request.identity)) throw new Error('Guest grant revoked');
  const sources = request.sources.map(s => String(s).toLowerCase());
  if (!sources.length || sources.some(s => !['camera','microphone','1','2'].includes(s))) throw new Error('Guest source not allowed');
}
