import type { Response } from "express";
import type { AuthRequest } from "../middleware/auth.middleware";
import { prisma } from "../prisma";
import { COMMENT_USER, formatComment } from "../services/feed.service";
import { replyStats } from "../services/reply-actions";
import { hideSensitiveForViewer, sensitiveFilter } from "../services/sensitive-content.service";

async function visibility(userId: string) {
  const [blocks, hide] = await Promise.all([
    prisma.blockedUser.findMany({ where: { OR: [{ userId }, { targetId: userId }] }, select: { userId: true, targetId: true } }),
    hideSensitiveForViewer(userId),
  ]);
  const excluded = blocks.map(b => b.userId === userId ? b.targetId : b.userId);
  const visible = {
    moderationRemovedAt: null, userId: { notIn: excluded }, user: { status: "ACTIVE" },
    post: { moderationRemovedAt: null, authorId: { notIn: excluded }, author: { status: "ACTIVE" }, ...sensitiveFilter(hide) },
  };
  return { excluded, visible };
}

export async function replyAction(req: AuthRequest, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "private, no-store");
  const userId = req.user?.userId;
  if (!userId) { res.sendStatus(401); return; }
  const { id: postId, commentId, action } = req.params;
  const reading = req.method === "GET";
  if (!reading && !(action === "save" || action === "repost" || (action === "view" && req.method === "PUT"))) {
    res.sendStatus(400); return;
  }
  try {
    const { visible } = await visibility(userId);
    const where = { id: commentId, postId, ...visible };
    const comment = reading
      ? await prisma.postComment.findFirst({ where, include: {
          user: { select: COMMENT_USER }, likes: { where: { userId }, select: { id: true } },
          _count: { select: { likes: true, replies: true } },
        } })
      : await prisma.postComment.findFirst({ where, select: { id: true } });
    if (!comment) { res.sendStatus(404); return; }
    if (!reading) {
      const data = { commentId, userId, kind: action };
      if (req.method === "DELETE") await prisma.replyAction.deleteMany({ where: data });
      else await prisma.replyAction.createMany({ data: [data], skipDuplicates: true });
    }
    const engagement = (await replyStats(userId, [commentId])).get(commentId);
    res.json(reading ? { ...formatComment(comment), engagement } : engagement);
  } catch { res.status(500).json({ error: "Reply unavailable" }); }
}

export async function profileReplies(req: AuthRequest, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "private, no-store");
  const viewer = req.user?.userId;
  if (!viewer) { res.sendStatus(401); return; }
  const { owner, action } = req.params;
  if (action !== "repost" && !(action === "save" && viewer === owner)) { res.sendStatus(404); return; }
  try {
    const { visible, excluded } = await visibility(viewer);
    if (excluded.includes(owner)) { res.sendStatus(404); return; }
    const cursor = typeof req.query.cursor === "string" ? req.query.cursor : undefined;
    const rows = await prisma.replyAction.findMany({
      where: { userId: owner, user: { status: "ACTIVE" }, kind: action, comment: visible },
      select: { id: true, comment: { select: { id: true, postId: true, content: true, user: { select: { username: true } } } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 21,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    res.json({ items: rows.slice(0, 20).map(row => row.comment), nextCursor: rows.length > 20 ? rows[19].id : undefined });
  } catch { res.status(500).json({ error: "Replies unavailable" }); }
}
