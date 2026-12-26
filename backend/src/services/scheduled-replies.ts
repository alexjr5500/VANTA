import { prisma } from "../prisma";
import { feedService } from "./feed.service";

export async function publishScheduledReplies() {
  const now = new Date();
  // Never publish stale messages after a long outage. Remove failed drafts after a week.
  const cutoff = new Date(now.getTime() - 86400000);
  await prisma.scheduledReply.deleteMany({ where: { sendAt: { lt: new Date(now.getTime() - 7 * 86400000) } } });
  await prisma.scheduledReply.updateMany({ where: { sendAt: { lt: cutoff }, attempts: { lt: 3 } }, data: { attempts: 3 } });
  const due = await prisma.scheduledReply.findMany({
    where: { sendAt: { gte: cutoff, lte: now }, retryAt: { lte: now }, attempts: { lt: 3 } },
    orderBy: { sendAt: "asc" }, take: 25,
  });
  for (const row of due) {
    try {
      await feedService.commentOnPost(row.postId, row.userId, row.content, row.parentId ?? undefined, [], {
        place: row.place ?? undefined, pollOptions: row.pollOptions, pollHours: row.pollHours ?? undefined,
      }, row.id);
    } catch {
      await prisma.scheduledReply.updateMany({
        where: { id: row.id, attempts: row.attempts },
        data: { attempts: { increment: 1 }, retryAt: new Date(Date.now() + 60000 * (row.attempts + 1)) },
      });
    }
  }
}
