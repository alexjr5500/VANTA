import type { Prisma, PrismaClient } from '@prisma/client';

/** A transaction-scoped lock shared by every API replica. The caller must use
 * the supplied transaction for membership writes. Never fall back to unlocked
 * work on timeout. No migration or persistent lock record is required. */
export function withLivePresenceLock<T>(db: Pick<PrismaClient, '$transaction'>, streamId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(hashtextextended(${'vanta:live-presence:' + streamId}, 0))`;
    return work(tx);
  }, { maxWait: 5000, timeout: 15000 });
}

/** Serialize membership changes per stream inside this socket server.
 * Multiple connections for one account share a single DB membership.
 * The Socket.IO adapter supplies the current room membership. */
export class LivePresenceQueue {
  private tails = new Map<string, Promise<unknown>>();
  async run<T>(streamId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(streamId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(work);
    this.tails.set(streamId, next);
    try { return await next; }
    finally { if (this.tails.get(streamId) === next) this.tails.delete(streamId); }
  }
}
export function hasOtherViewer(sockets: Array<{ id: string; data: { userId?: string; streamId?: string | null; liveViewer?: boolean } }>, socketId: string, userId: string, streamId: string) {
  return sockets.some(s => s.id !== socketId && s.data.userId === userId && s.data.streamId === streamId && s.data.liveViewer === true);
}
