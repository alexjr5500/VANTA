import { prisma } from "../prisma";

// Aggregate counts only. Neither viewer identities nor bookmark totals are public.
export async function replyStats(userId: string, ids: string[]) {
  const result = new Map(ids.map(id => [id, { views: 0, reposts: 0, saved: false, reposted: false }]));
  if (!ids.length) return result;
  const commentId = { in: ids };
  const [counts, mine] = await Promise.all([
    prisma.replyAction.groupBy({
      by: ["commentId", "kind"], where: { commentId, kind: { in: ["view", "repost"] } },
      _count: { _all: true },
    }),
    prisma.replyAction.findMany({
      where: { userId, commentId, kind: { in: ["save", "repost"] } },
      select: { commentId: true, kind: true },
    }),
  ]);
  for (const row of counts) {
    const stats = result.get(row.commentId);
    if (stats) stats[row.kind === "view" ? "views" : "reposts"] = row._count._all;
  }
  for (const row of mine) {
    const stats = result.get(row.commentId);
    if (stats) stats[row.kind === "save" ? "saved" : "reposted"] = true;
  }
  return result;
}
