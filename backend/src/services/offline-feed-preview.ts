import { prisma } from "../prisma";

export const offlinePublicAuthor = (viewerId: string) => ({
  status: "ACTIVE",
  userSettings: { is: { accountType: "PUBLIC", privacyProfile: "public", discoverability: true, searchVisibility: true, profileSearchVisibility: true } },
  blockedUsers: { none: { targetId: viewerId } },
  blockedBy: { none: { userId: viewerId } },
});

/** Freshly authorize only public, nonsensitive ordinary content already present
 * in this feed page. Never serialize media URLs, private metadata or whole rows. */
export async function buildOfflineFeedPreview(viewerId: string, items: readonly { id?: string; type?: string }[] = []) {
  try {
    const order = items.slice(0, 12).flatMap(item => {
      const id = item.id;
      if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) return [];
      if (item.type === "reel" && id.startsWith("video-")) return [{ kind: "reel", id: id.slice(6) }];
      if (item.type === "post" || !item.type) return [{ kind: "post", id }];
      return [];
    });
    const publicAuthor = offlinePublicAuthor(viewerId);
    const relation = { where: { userId: viewerId }, select: { id: true } };
    const postIds = order.filter(item => item.kind === "post").map(item => item.id);
    const reelIds = order.filter(item => item.kind === "reel").map(item => item.id);
    const [posts, reels] = await Promise.all([
      postIds.length ? prisma.post.findMany({
        where: { id: { in: postIds }, moderationRemovedAt: null, sensitiveContent: false, author: publicAuthor },
        select: { id: true, content: true, author: { select: { id: true, username: true } }, likes: relation, saves: relation, reposts: relation },
      }) : [],
      reelIds.length ? prisma.video.findMany({
        where: { id: { in: reelIds }, moderationRemovedAt: null, sensitiveContent: false, publishStatus: "PUBLISHED", creator: publicAuthor },
        select: { id: true, description: true, title: true, creator: { select: { id: true, username: true } }, likes: relation, saves: relation, reposts: relation },
      }) : [],
    ]);
    const rows = new Map([...posts.map(p => [`post:${p.id}`, { id: p.id, kind: "post", authorId: p.author.id, username: p.author.username, text: p.content.slice(0, 500), liked: !!p.likes.length, saved: !!p.saves.length, reposted: !!p.reposts.length }] as const),
      ...reels.map(p => [`reel:${p.id}`, { id: p.id, kind: "reel", authorId: p.creator.id, username: p.creator.username, text: (p.description || p.title).slice(0, 500), liked: !!p.likes.length, saved: !!p.saves.length, reposted: !!p.reposts.length }] as const)]);
    return order.flatMap(item => { const row = rows.get(`${item.kind}:${item.id}`); return row ? [row] : []; });
  } catch {
    // A preview enhancement must never block ordinary feed navigation.
    return [];
  }
}

/** Compact transport: positions refer to the same response's immutable feed
 * items, not to arbitrary client-selected IDs. Reuse text only if it matches
 * the freshly authorized database preview exactly (within the retained limit).
 * An edited/stale cached row, missing author, or unsupported item is omitted.
 * The three action bits always come from the fresh viewer-specific query. */
export async function buildOfflineFeedPreviewRefs(viewerId: string, items: readonly { id?: string; type?: string; content?: unknown; author?: { id?: unknown; username?: unknown } }[] = []): Promise<[number, number][]> {
  const rows = await buildOfflineFeedPreview(viewerId, items);
  const eligible = new Map(rows.map(row => [`${row.kind}:${row.id}`, row] as const));
  return items.slice(0, 12).flatMap((item, index): [number, number][] => {
    const kind = item.type === "reel" ? "reel" : item.type === "post" || !item.type ? "post" : null;
    if (typeof item.id !== "string" || !kind || (kind === "reel" && !item.id.startsWith("video-"))) return [];
    const id = kind === "reel" ? item.id.slice(6) : item.id;
    const row = eligible.get(`${kind}:${id}`);
    if (!row || item.author?.id !== row.authorId || item.author?.username !== row.username ||
        typeof item.content !== "string" || item.content.slice(0, 500) !== row.text) return [];
    return [[index, Number(row.liked) | (Number(row.saved) << 1) | (Number(row.reposted) << 2)]];
  });
}
