import { createHash } from "node:crypto";
import { prisma } from "../prisma";
import { parseReplyAudience } from "../security/replyAudience";
import { parseAttachmentMetadata, validatePostTags } from "./post-attachment-metadata";
import { cacheService, CACHE_KEYS } from "./cache.service";
import { notificationService } from "./notification.service";

export async function publishComposerPost(authorId: string, body: Record<string, any>) {
  const clientId = body.clientPublishId;
  if (typeof clientId !== "string" || !/^[a-zA-Z0-9_-]{16,80}$/.test(clientId)) throw new Error("Invalid publish key");
  const caption = typeof body.content === "string" ? body.content.trim() : "";
  if (caption.length > 6000) throw new Error("Post is too long");
  const ids: string[] = body.media?.fileIds ?? [];
  if (!Array.isArray(ids) || ids.length > 10 || ids.some(id => typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(id)) || new Set(ids).size !== ids.length) throw new Error("Invalid media selection");
  if (!caption && !ids.length) throw new Error("Content or media is required");
  const replyAudience = parseReplyAudience(body.replyAudience);
  const fingerprint = createHash("sha256").update(JSON.stringify([caption, ids, replyAudience, body.attachmentMetadata ?? null])).digest("hex");
  const where = { authorId_clientId: { authorId, clientId } };
  const recover = async () => {
    const receipt = await prisma.postPublicationReceipt.findUnique({ where });
    if (!receipt) return null;
    if (receipt.fingerprint !== fingerprint) throw new Error("Publish key is already used for different content");
    return { id: receipt.resultId, type: receipt.resultType };
  };
  const prior = await recover();
  if (prior) return prior;
  const owned = ids.length ? await prisma.uploadedFile.findMany({
    where: { id: { in: ids }, userId: authorId, deletedAt: null },
    select: { id: true, url: true, fileType: true, category: true, recordType: true },
  }) : [];
  const ordered = ids.map(id => owned.find(file => file.id === id));
  if (ordered.some(file => !file || !file.url || !["IMAGE", "VIDEO"].includes(file.fileType) || !["post-image", "post-video", "post-media", "generic"].includes(file.category))) throw new Error("Missing or invalid media upload");
  const files = ordered.map(file => file!);
  const photos = files.filter(file => file.fileType === "IMAGE");
  const videos = files.filter(file => file.fileType === "VIDEO");
  const metadata = photos.length ? parseAttachmentMetadata(body.attachmentMetadata, photos) : undefined;
  if (!photos.length && body.attachmentMetadata != null) throw new Error("Photo metadata requires a photo");
  if (metadata) await validatePostTags(authorId, metadata.taggedUserIds);
  let result: { id: string; type: string };
  try {
    result = await prisma.$transaction(async tx => {
      // Reserve the key before creating any content. A concurrent retry blocks
      // on the same unique key and cannot publish another copy.
      await tx.postPublicationReceipt.create({ data: { authorId, clientId, fingerprint, resultId: "", resultType: "" } });
      let postId: string | undefined;
      let reelId: string | undefined;
      if (photos.length || !videos.length) {
        const post = await tx.post.create({ data: { authorId, content: caption, mediaUrl: photos[0]?.url, replyAudience, ...(metadata ? { attachmentMetadata: metadata } : {}) } });
        postId = post.id;
        for (const file of photos) {
          const linked = await tx.uploadedFile.updateMany({ where: { id: file.id, userId: authorId, deletedAt: null, recordType: null }, data: { recordType: "Post", recordId: postId } });
          if (linked.count !== 1) throw new Error("Photo upload was already used");
        }
      }
      for (const file of videos) {
        const reel = await tx.video.create({ data: { creatorId: authorId, title: caption.slice(0, 120) || "Reel", description: caption || undefined, videoUrl: file.url, publishStatus: "PUBLISHED", replyAudience } });
        reelId ??= reel.id;
        const linked = await tx.uploadedFile.updateMany({ where: { id: file.id, userId: authorId, deletedAt: null, recordType: null }, data: { recordType: "Video", recordId: reel.id, category: "reel" } });
        if (linked.count !== 1) throw new Error("Video upload was already used");
      }
      const published = { id: postId ?? "video-" + reelId!, type: postId ? "post" : "reel" };
      await tx.postPublicationReceipt.update({ where, data: { resultId: published.id, resultType: published.type } });
      return published;
    });
  } catch (error) {
    const recovered = await recover();
    if (recovered) return recovered;
    throw error;
  }
  await Promise.allSettled([cacheService.delPattern(`feed:${authorId}:*`), cacheService.delPattern("homefeed:*"), cacheService.del(CACHE_KEYS.TRENDING), cacheService.del(CACHE_KEYS.EXPLORE)]);
  const kind = result.type === "post" ? "post" : "reel";
  await notificationService.notifyPublishedMentions(authorId, caption, { kind, id: kind === "post" ? result.id : result.id.replace(/^video-/, "") }).catch(() => undefined);
  return result;
}
