import type { PrismaClient } from '@prisma/client';
import { assertLiveAudience } from '../security/liveAudience';

/**
 * Serialize roster changes on the stream row across API instances. Membership
 * and counters commit together; repeated joins never increment totals twice.
 * This is a user roster, not a per-device presence or watch-time measurement.
 */
export async function changeLiveViewerRoster(db: PrismaClient, streamId: string, userId: string, action: 'join' | 'leave'): Promise<number> {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "LiveStream" WHERE id = ${streamId} FOR UPDATE`;
    const stream = await tx.liveStream.findUnique({
      where: { id: streamId, moderationRemovedAt: null },
      select: { id: true, hostId: true, active: true, status: true, bannedUsers: true, peakViewers: true },
    });
    if (!stream?.active || stream.status !== 'LIVE') {
      if (action === 'leave') return 0;
      throw new Error('Stream is not live');
    }
    let joined = false;
    if (action === 'join') {
      await assertLiveAudience(stream, userId, tx);
      const existing = await tx.streamViewer.findUnique({ where: { streamId_userId: { streamId, userId } }, select: { id: true } });
      if (!existing) {
        await tx.streamViewer.create({ data: { streamId, userId }, select: { id: true } });
        joined = true;
      }
    } else {
      await tx.streamViewer.deleteMany({ where: { streamId, userId } });
    }
    const count = await tx.streamViewer.count({ where: { streamId } });
    await tx.liveStream.updateMany({
      where: { id: streamId, active: true, status: 'LIVE', moderationRemovedAt: null },
      data: { viewerCount: count, peakViewers: Math.max(count, stream.peakViewers), ...(joined ? { totalViewers: { increment: 1 } } : {}) },
    });
    return count;
  }, { isolationLevel: 'ReadCommitted', maxWait: 10000, timeout: 15000 });
}
