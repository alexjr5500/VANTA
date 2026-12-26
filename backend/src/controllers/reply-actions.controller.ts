import { replyExtras, scheduleTime } from "../services/reply-tools";
import { assertReplyAllowed } from "../security/replyAudience";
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

export async function replyPoll(req: AuthRequest, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "private, no-store");
  const userId = req.user?.userId;
  if (!userId) { res.sendStatus(401); return; }
  try {
    const { id: postId, commentId } = req.params;
    const { visible } = await visibility(userId);
    const poll = await prisma.postComment.findFirst({
      where: { id: commentId, postId, ...visible },
      select: { pollOptions: true, pollEndsAt: true },
    });
    if (!poll?.pollEndsAt) { res.sendStatus(404); return; }
    if (req.method === "PUT") {
      const choice = req.body?.choice;
      if (!Number.isInteger(choice) || choice < 0 || choice >= poll.pollOptions.length) { res.sendStatus(400); return; }
      // The database clock and the unique key decide close-time and repeat taps.
      await prisma.$executeRaw`
        INSERT INTO "ReplyVote" ("commentId", "userId", "choice")
        SELECT c.id, ${userId}, ${choice}::integer FROM "PostComment" c
        JOIN "User" u ON u.id = ${userId}
        WHERE c.id = ${commentId} AND u.status = 'ACTIVE' AND c."moderationRemovedAt" IS NULL
          AND c."pollEndsAt" > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
        ON CONFLICT ("commentId", "userId") DO NOTHING`;
    }
    const [mine, totals] = await prisma.$transaction([
      prisma.replyVote.findUnique({ where: { commentId_userId: { commentId, userId } }, select: { choice: true } }),
      prisma.replyVote.groupBy({ by: ["choice"], where: { commentId }, _count: { _all: true } }),
    ]);
    const closed = poll.pollEndsAt.getTime() <= Date.now();
    const counts = poll.pollOptions.map((_, i) => totals.find(t => t.choice === i)?._count._all ?? 0);
    res.json({ choice: mine?.choice ?? null, closed, total: counts.reduce((a, b) => a + b, 0), counts: mine || closed ? counts : null });
  } catch { res.status(500).json({ error: "Poll unavailable" }); }
}

export async function scheduledReplies(req: AuthRequest, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "private, no-store");
  const userId = req.user?.userId;
  if (!userId) { res.sendStatus(401); return; }
  const { id: postId, scheduleId } = req.params;
  try {
    if (req.method === "DELETE") {
      const result = await prisma.scheduledReply.deleteMany({ where: { id: scheduleId, userId, postId } });
      if (!result.count) { res.sendStatus(404); return; }
      res.json({ cancelled: true }); return;
    }
    if (req.method === "GET") {
      const items = await prisma.scheduledReply.findMany({
        where: { userId, postId }, orderBy: { sendAt: "asc" }, take: 50,
        select: { id: true, content: true, sendAt: true, attempts: true, place: true, pollOptions: true },
      });
      res.json({ items }); return;
    }
    const input = req.body || {};
    const content = typeof input.content === "string" ? input.content.trim() : "";
    if (!content || content.length > 2000 || input.mediaFileIds?.length) {
      res.status(400).json({ error: "Scheduled replies require text and cannot include media." }); return;
    }
    let extras, sendAt;
    try { extras = replyExtras(input); sendAt = scheduleTime(input.sendAt); }
    catch { res.status(400).json({ error: "Check the schedule, place and poll choices." }); return; }
    const parentId = typeof input.parentId === "string" && input.parentId ? input.parentId : undefined;
    const { visible } = await visibility(userId);
    const post = await prisma.post.findFirst({ where: { id: postId, ...visible.post },
      select: { authorId: true, content: true, replyAudience: true } });
    const actor = await prisma.user.findFirst({ where: { id: userId, status: "ACTIVE" }, select: { id: true, username: true, verified: true } });
    if (!post || !actor || (parentId && !await prisma.postComment.findFirst({ where: { id: parentId, postId, ...visible }, select: { id: true } }))) {
      res.sendStatus(404); return;
    }
    try { await assertReplyAllowed(post, actor); } catch { res.sendStatus(403); return; }
    if (await prisma.scheduledReply.count({ where: { userId } }) >= 50) { res.sendStatus(429); return; }
    const row = await prisma.scheduledReply.create({
      data: { userId, postId, parentId, content, sendAt, ...extras }, select: { id: true, sendAt: true },
    });
    res.status(201).json(row);
  } catch { res.status(500).json({ error: "Schedule unavailable" }); }
}
