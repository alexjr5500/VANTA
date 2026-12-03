import { prisma } from "../prisma";
import { BADGE_USER_SELECT, enrichPublicUser } from "./public-verification";

export function rankHashtags(captions: string[], prefix: string, limit: number) {
  const counts = new Map<string, number>();
  for (const caption of captions) {
    const plain = caption.replace(/(?:https?:\/\/|www\.)[^\s<>"']+/gi, " ");
    const tags = new Set(Array.from(plain.matchAll(/(?:^|[\s([{])#([a-zA-Z0-9_]{2,30})(?![a-zA-Z0-9_])/g), match => match[1].toLowerCase()));
    for (const tag of tags) if (tag.startsWith(prefix)) counts.set(tag, (counts.get(tag) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([tag, count]) => ({ tag, count }));
}

const visibleAccount = (viewerId: string) => ({
  status: "ACTIVE",
  blockedUsers: { none: { targetId: viewerId } },
  blockedBy: { none: { userId: viewerId } },
});

export async function composerHashtags(viewerId: string, prefix: string) {
  const author = { ...visibleAccount(viewerId), OR: [
    { userSettings: null }, { userSettings: { is: { accountType: "PUBLIC", privacyProfile: "public", discoverability: true, searchVisibility: true, profileSearchVisibility: true } } },
  ] };
  const since = new Date(Date.now() - (prefix ? 30 : 7) * 86400000);
  const [posts, reels] = await Promise.all([
    prisma.post.findMany({
      where: { moderationRemovedAt: null, sensitiveContent: false, createdAt: { gte: since }, author,
        ...(prefix ? { content: { contains: "#" + prefix, mode: "insensitive" as const } } : {}) },
      orderBy: { createdAt: "desc" }, take: 400, select: { content: true },
    }),
    prisma.video.findMany({
      where: { moderationRemovedAt: null, sensitiveContent: false, publishStatus: "PUBLISHED", videoUrl: { not: null }, createdAt: { gte: since }, creator: author,
        ...(prefix ? { OR: [{ description: { contains: "#" + prefix, mode: "insensitive" as const } }, { title: { contains: "#" + prefix, mode: "insensitive" as const } }] } : {}) },
      orderBy: { createdAt: "desc" }, take: 400, select: { title: true, description: true },
    }),
  ]);
  return rankHashtags([...posts.map(post => post.content), ...reels.map(reel => [reel.title, reel.description].filter(Boolean).join(" "))], prefix, 12);
}

export async function composerMentions(viewerId: string, prefix: string) {
  const users = await prisma.user.findMany({
    where: {
      ...visibleAccount(viewerId), id: { not: viewerId },
      AND: [
        prefix ? { OR: [{ username: { startsWith: prefix, mode: "insensitive" } }, { fullName: { startsWith: prefix, mode: "insensitive" } }] } : { followers: { some: { followerId: viewerId } } },
        { OR: [{ userSettings: null }, { userSettings: { is: { discoverability: true, searchVisibility: true, profileSearchVisibility: true, mentionPermissions: "everyone" } } },
          { userSettings: { is: { discoverability: true, searchVisibility: true, profileSearchVisibility: true, mentionPermissions: { in: ["following", "followers"] } } }, followers: { some: { followerId: viewerId } } }] },
      ],
    },
    select: { id: true, username: true, fullName: true, avatar: true, verified: true, ...BADGE_USER_SELECT,
      profile: { select: { avatarUrl: true } }, followers: { where: { followerId: viewerId }, select: { followerId: true }, take: 1 } },
    orderBy: { username: "asc" }, take: 30,
  });
  return users.map(({ followers, ...user }) => ({ ...enrichPublicUser(user), following: followers.length > 0 }))
    .sort((a, b) => Number(b.username.toLowerCase() === prefix) - Number(a.username.toLowerCase() === prefix) || Number(b.following) - Number(a.following)).slice(0, 12);
}
