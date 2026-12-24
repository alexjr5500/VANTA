import { orderedPostAttachments, postMetadataForViewer } from "./post-attachment-metadata";
import { prisma } from "../prisma";
import { emitSocialEvent, emitSocialEventToUser } from "./social-events.service";
import { contentViewService } from "./content-view.service";
import { BADGE_USER_SELECT, enrichItemAuthors } from "./public-verification";

export class PostService {
  async savePost(userId: string, postId: string, ensure = false) {
    const post = await prisma.post.findUnique({ where: { id: postId, moderationRemovedAt: null }, select: { id: true } });
    if (!post) throw new Error("Post not found");
    if (ensure) {
      const added = await prisma.postSave.createMany({ data: [{ userId, postId }], skipDuplicates: true });
      if (added.count) emitSocialEventToUser(userId, "social:bookmark-updated", { postId, saved: true });
      return { saved: true };
    }
    const existing = await prisma.postSave.findUnique({
      where: { userId_postId: { userId, postId } },
    });

    if (existing) {
      await prisma.postSave.delete({ where: { id: existing.id } });
      emitSocialEventToUser(userId, "social:bookmark-updated", { postId, saved: false });
      return { saved: false, message: "Post unsaved successfully" };
    }

    await prisma.postSave.create({
      data: { userId, postId },
    });

    emitSocialEventToUser(userId, "social:bookmark-updated", { postId, saved: true });
    return { saved: true, message: "Post saved successfully" };
  }

  async unsavePost(userId: string, postId: string) {
    const removed = await prisma.postSave.deleteMany({
      where: { userId, postId },
    });

    if (removed.count) emitSocialEventToUser(userId, "social:bookmark-updated", { postId, saved: false });
    return { saved: false, message: "Post unsaved successfully" };
  }

  async getSavedPosts(userId: string, cursor?: string, limit: number = 20) {
    const saves = await prisma.postSave.findMany({
      where: { userId, post: { moderationRemovedAt: null } },
      orderBy: { createdAt: "desc" },
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: {
        post: {
          include: {
            author: {
              select: {
                id: true,
                username: true,
                fullName: true,
                avatar: true,
                verified: true,
                ...BADGE_USER_SELECT,
              },
            },
            _count: { select: { likes: true, comments: true, saves: true } },
          },
        },
      },
    });

    const nextCursor = saves.length > limit ? saves.pop()?.id : undefined;
    const rows = saves.length ? await prisma.uploadedFile.findMany({
      where: { recordType: 'Post', recordId: { in: saves.map(save => save.post.id) }, deletedAt: null },
      select: { id: true, recordId: true, url: true, fileType: true, mimeType: true, thumbnailUrl: true },
      orderBy: { createdAt: 'asc' },
    }) : [];
    const byPost = new Map<string, typeof rows>();
    for (const row of rows) {
      if (!row.recordId) continue;
      const list = byPost.get(row.recordId) ?? [];
      list.push(row);
      byPost.set(row.recordId, list);
    }
    return {
      items: saves.map((s) => enrichItemAuthors({
        ...s.post,
        attachments: orderedPostAttachments(byPost.get(s.post.id) ?? [], s.post.attachmentMetadata),
        savedAt: s.createdAt,
        likesCount: (s.post as any)._count.likes,
        commentsCount: (s.post as any)._count.comments,
        savesCount: (s.post as any)._count.saves,
        isSaved: true,
      })),
      nextCursor,
    };
  }

  async sharePost(postId: string, userId: string, destination = "COPY_LINK") {
    const post = await prisma.$transaction(async (tx) => {
      const updated = await tx.post.update({ where: { id: postId, moderationRemovedAt: null }, data: { shareCount: { increment: 1 } }, select: { shareCount: true } });
      await tx.interactionEvent.create({
        data: { userId, eventType: "POST_SHARE", targetType: "POST", targetId: postId, metadata: JSON.stringify({ destination }) },
      });
      return updated;
    });
    emitSocialEvent("social:post-updated", { postId, shares: post.shareCount });
    return { shared: true, shareCount: post.shareCount };
  }

  // Toggle a repost of a normal post. Reposts show on the reposter's profile Reposts tab.
  async repostPost(postId: string, userId: string, ensure = false, remove = false) {
    const post = await prisma.post.findUnique({ where: { id: postId, moderationRemovedAt: null }, select: { id: true } });
    if (!post) throw new Error("Post not found");
    if (remove) {
      const removed = await prisma.postRepost.deleteMany({ where: { userId, postId } });
      const reposts = await prisma.postRepost.count({ where: { postId } });
      if (removed.count) emitSocialEvent("social:post-updated", { postId, reposts });
      return { reposted: false, reposts };
    }
    if (ensure) {
      const added = await prisma.postRepost.createMany({ data: [{ userId, postId }], skipDuplicates: true });
      const reposts = await prisma.postRepost.count({ where: { postId } });
      if (added.count) emitSocialEvent("social:post-updated", { postId, reposts });
      return { reposted: true, reposts };
    }
    const existing = await prisma.postRepost.findUnique({ where: { userId_postId: { userId, postId } } });
    if (existing) await prisma.postRepost.delete({ where: { id: existing.id } });
    else await prisma.postRepost.create({ data: { userId, postId } });
    const reposts = await prisma.postRepost.count({ where: { postId } });
    emitSocialEvent("social:post-updated", { postId, reposts });
    return { reposted: !existing, reposts };
  }

  async getPostById(postId: string, userId?: string) {
    const post = await prisma.post.findUnique({
      where: { id: postId, moderationRemovedAt: null },
      include: {
        author: {
          select: {
            id: true,
            username: true,
            fullName: true,
            avatar: true,
            verified: true,
            ...BADGE_USER_SELECT,
          },
        },
        reposts: userId ? { where: { userId }, select: { id: true } } : false,
        likes: userId ? { where: { userId }, select: { id: true } } : false,
        saves: userId ? { where: { userId }, select: { id: true } } : false,
        _count: { select: { likes: true, comments: true, saves: true, reposts: true } },
      },
    });

    if (!post) throw new Error("Post not found");

    // Match Home feed serialization: include every linked upload in its
    // original selection order, while retaining mediaUrl for legacy clients.
    const files = await prisma.uploadedFile.findMany({
      where: { recordType: "Post", recordId: post.id, deletedAt: null },
      select: { id: true, url: true, thumbnailUrl: true, mimeType: true, fileType: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    });
    const attachments = orderedPostAttachments(files, post.attachmentMetadata);
    const [metadata] = await postMetadataForViewer([post], userId);
    const { attachmentMetadata: _privateMetadata, ...publicPost } = post;
    const mediaUrl = attachments[0]?.url || (post as any).mediaUrl || null;

    return enrichItemAuthors({
      ...publicPost,
      ...metadata,
      mediaUrl,
      attachments: attachments.length > 0 ? attachments : mediaUrl ? [{ url: mediaUrl }] : [],
      isReposted: Boolean(post.reposts?.length),
      reposts: post._count.reposts,
      isLiked: userId ? (post as any).likes?.length > 0 : false,
      isSaved: userId ? (post as any).saves?.length > 0 : false,
      likes: undefined,
      saves: undefined,
      likesCount: (post as any)._count.likes,
      commentsCount: (post as any)._count.comments,
      savesCount: (post as any)._count.saves,
    });
  }

  async viewPost(postId: string, userId: string) {
    return contentViewService.record("POST", postId, userId);
  }
}

export const postService = new PostService();
