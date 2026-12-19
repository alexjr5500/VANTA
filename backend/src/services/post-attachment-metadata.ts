import { prisma } from "../prisma";

export type PostAttachmentMetadata = {
  order: string[];
  descriptions: { fileId: string; altText: string }[];
  taggedUserIds: string[];
  location: string;
};
type Photo = { id: string; url: string; fileType: string; mimeType?: string; thumbnailUrl?: string | null };
const modeAllows = (mode: unknown, follows: boolean) => {
  const value = String(mode ?? "everyone").toLowerCase();
  return value === "everyone" || (["following", "followers"].includes(value) && follows);
};

export function parseAttachmentMetadata(raw: unknown, photos: Photo[]): PostAttachmentMetadata {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const order = photos.map(file => file.id);
  const descriptions: PostAttachmentMetadata["descriptions"] = [];
  if (value.descriptions !== undefined) {
    if (!Array.isArray(value.descriptions) || value.descriptions.length > 10) throw new Error("Invalid media descriptions");
    for (const entry of value.descriptions) {
      if (!entry || typeof entry.fileId !== "string" || !order.includes(entry.fileId) ||
          typeof entry.altText !== "string" || entry.altText.length > 1000 ||
          descriptions.some(item => item.fileId === entry.fileId)) throw new Error("Invalid media description");
      if (entry.altText.trim()) descriptions.push({ fileId: entry.fileId, altText: entry.altText.trim() });
    }
  }
  const ids = value.taggedUserIds ?? [];
  if (!Array.isArray(ids) || ids.length > 10 || ids.some(id => typeof id !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(id))) throw new Error("Invalid tagged accounts");
  const location = value.location ?? "";
  if (typeof location !== "string" || location.length > 120) throw new Error("Location must be at most 120 characters");
  return { order, descriptions, taggedUserIds: [...new Set(ids as string[])], location: location.trim() };
}

export async function validatePostTags(authorId: string, ids: string[]) {
  if (!ids.length) return;
  const [users, settings, follows, blocks] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids }, status: "ACTIVE" }, select: { id: true } }),
    prisma.userSettings.findMany({ where: { userId: { in: ids } }, select: { userId: true, privacyTagging: true, tagPermissions: true, discoverability: true, searchVisibility: true, profileSearchVisibility: true } }),
    prisma.follow.findMany({ where: { followerId: authorId, followingId: { in: ids } }, select: { followingId: true } }),
    prisma.blockedUser.findMany({ where: { OR: [{ userId: authorId, targetId: { in: ids } }, { targetId: authorId, userId: { in: ids } }] }, select: { userId: true, targetId: true } }),
  ]);
  const allowed = new Set(users.map(user => user.id));
  if (ids.some(id => {
    const prefs = settings.find(item => item.userId === id);
    const following = follows.some(item => item.followingId === id);
    return id === authorId || !allowed.has(id) || blocks.some(item => item.userId === id || item.targetId === id) ||
      prefs?.discoverability === false || prefs?.searchVisibility === false || prefs?.profileSearchVisibility === false ||
      !modeAllows(prefs?.privacyTagging, following) || !modeAllows(prefs?.tagPermissions, following);
  })) throw new Error("One or more accounts cannot be tagged. Remove them and try again.");
}

function stored(raw: unknown): Partial<PostAttachmentMetadata> {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Partial<PostAttachmentMetadata> : {};
}

export function orderedPostAttachments<T extends Photo>(files: T[], raw: unknown) {
  const metadata = stored(raw);
  const order = Array.isArray(metadata.order) ? metadata.order : [];
  const descriptions = Array.isArray(metadata.descriptions) ? metadata.descriptions : [];
  const rank = (id: string) => { const index = order.indexOf(id); return index < 0 ? Number.MAX_SAFE_INTEGER : index; };
  return [...files].sort((a, b) => rank(a.id) - rank(b.id)).map(file => ({
    id: file.id, url: file.url, type: file.fileType, mimeType: file.mimeType,
    ...(file.thumbnailUrl ? { thumbnailUrl: file.thumbnailUrl } : {}),
    altText: descriptions.find(item => item?.fileId === file.id)?.altText || undefined,
  }));
}

/** Resolve live account names, never stale stored names; suppress blocked or
 * undiscoverable accounts for the current viewer. */
export async function postMetadataForViewer(posts: { attachmentMetadata?: unknown }[], viewerId?: string) {
  const ids = [...new Set(posts.flatMap(post => {
    const tags = stored(post.attachmentMetadata).taggedUserIds;
    return Array.isArray(tags) ? tags.filter(id => typeof id === "string").slice(0, 10) : [];
  }))];
  const accounts = ids.length ? await prisma.user.findMany({
    where: { id: { in: ids }, status: "ACTIVE", AND: [
      { OR: [{ userSettings: null }, { userSettings: { discoverability: true, searchVisibility: true, profileSearchVisibility: true } }] },
      ...(viewerId ? [{ blockedUsers: { none: { targetId: viewerId } }, blockedBy: { none: { userId: viewerId } } }] : []),
    ] },
    select: { id: true, username: true },
  }) : [];
  const byId = new Map(accounts.map(user => [user.id, user]));
  return posts.map(post => {
    const metadata = stored(post.attachmentMetadata);
    return { location: typeof metadata.location === "string" ? metadata.location : undefined,
      taggedPeople: Array.isArray(metadata.taggedUserIds) ? metadata.taggedUserIds.flatMap(id => {
        const account = byId.get(id); return account ? [account] : [];
      }) : [] };
  });
}
