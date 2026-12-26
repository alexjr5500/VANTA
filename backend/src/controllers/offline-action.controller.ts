import type { Response } from "express";
import type { AuthRequest } from "../middleware/auth.middleware";
import { prisma } from "../prisma";
import { feedService } from "../services/feed.service";
import { postService } from "../services/post.service";
import { offlinePublicAuthor } from "../services/offline-feed-preview";

/** Set the requested state, never toggle. Revalidate visibility and moderation
 * against the live database even when a locally cached preview was eligible. */
async function applyOfflineAction(req: AuthRequest, res: Response, kind: "post" | "reel"): Promise<void> {
  const userId = req.user?.userId;
  const id = req.params.id;
  const action = req.params.action;
  const active = req.body?.active;
  if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id) || !["like", "save", "repost"].includes(action) || typeof active !== "boolean") {
    res.status(400).json({ error: "Invalid offline action" }); return;
  }
  try {
    const actor = await prisma.user.findUnique({ where: { id: userId }, select: { status: true } });
    if (actor?.status !== "ACTIVE") { res.status(403).json({ error: "Account unavailable" }); return; }
    const author = offlinePublicAuthor(userId);
    if (kind === "post") {
      const post = await prisma.post.findFirst({ where: { id, moderationRemovedAt: null, sensitiveContent: false, author }, select: { id: true } });
      if (!post) { res.status(404).json({ error: "Post unavailable" }); return; }
      if (action === "like") res.json(await feedService.likePost(id, userId, active, !active));
      else if (action === "save") res.json(active ? await postService.savePost(userId, id, true) : await postService.unsavePost(userId, id));
      else res.json(await postService.repostPost(id, userId, active, !active));
      return;
    }
    const reel = await prisma.video.findFirst({ where: { id, moderationRemovedAt: null, sensitiveContent: false, publishStatus: "PUBLISHED", creator: author }, select: { id: true } });
    if (!reel) { res.status(404).json({ error: "Reel unavailable" }); return; }
    const data = { userId, videoId: id };
    if (action === "like") {
      if (active) await prisma.videoLike.createMany({ data: [data], skipDuplicates: true });
      else await prisma.videoLike.deleteMany({ where: data });
      res.json({ liked: active, likeCount: await prisma.videoLike.count({ where: { videoId: id } }) });
    } else if (action === "save") {
      if (active) await prisma.videoSave.createMany({ data: [data], skipDuplicates: true });
      else await prisma.videoSave.deleteMany({ where: data });
      res.json({ saved: active });
    } else {
      if (active) await prisma.reelRepost.createMany({ data: [data], skipDuplicates: true });
      else await prisma.reelRepost.deleteMany({ where: data });
      res.json({ reposted: active, reposts: await prisma.reelRepost.count({ where: { videoId: id } }) });
    }
  } catch {
    // Database/provider failures are not terminal rejections; retain the outbox.
    res.status(503).json({ error: "Offline action could not be confirmed. Retry later." });
  }
}

export const offlinePostAction = (req: AuthRequest, res: Response) => applyOfflineAction(req, res, "post");
export const offlineReelAction = (req: AuthRequest, res: Response) => applyOfflineAction(req, res, "reel");
