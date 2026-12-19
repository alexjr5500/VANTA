import type { Response } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import type { AuthenticatedRequest } from '../security';
import { activeCelebrations, EMPTY_CELEBRATIONS, parseCelebrationConfig } from '../services/celebrations';
import { christmasTag, hasChristmasTag } from '../services/christmas-hub';

export async function getChristmasHub(req: AuthenticatedRequest, res: Response): Promise<void> {
  res.set('Cache-Control', 'private, no-store');
  const userId = req.user?.userId;
  if (!userId) { res.status(401).json({ error: 'Authentication required' }); return; }
  try {
    const [row, viewer] = await Promise.all([
      prisma.platformSetting.findUnique({ where: { key: 'celebrations.v1' } }),
      prisma.user.findUnique({ where: { id: userId }, select: { country: true } }),
    ]);
    const config = row ? parseCelebrationConfig(JSON.parse(row.value)) : EMPTY_CELEBRATIONS;
    const active = activeCelebrations(config, viewer?.country, Date.now())
      .find(event => event.kind === 'christmas' && event.id === req.params.eventId);
    const event = config.celebrations.find(entry => entry.id === active?.id);
    if (!event) { res.status(404).json({ error: 'Christmas is not available' }); return; }

    const publicAuthor: Prisma.UserWhereInput = {
      status: 'ACTIVE',
      blockedBy: { none: { userId } },
      blockedUsers: { none: { targetId: userId } },
      mutedBy: { none: { userId } },
      OR: [
        { userSettings: null },
        { userSettings: { is: { accountType: { in: ['PUBLIC', 'CREATOR'] }, privacyProfile: 'public', discoverability: true, searchVisibility: true, profileSearchVisibility: true } } },
      ],
    };
    const published = {
      createdAt: { gte: new Date(event.startsAt), lt: new Date(event.endsAt) },
      moderationRemovedAt: null, sensitiveContent: false,
    };
    const tag = { contains: christmasTag, mode: 'insensitive' as const };
    const author = { select: { username: true } } as const;
    const order = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
    const [posts, reels] = await Promise.all([
      prisma.post.findMany({
        where: { ...published, author: publicAuthor, content: tag }, orderBy: order, take: 30,
        select: { id: true, content: true, author, createdAt: true },
      }),
      prisma.video.findMany({
        where: { ...published, creator: publicAuthor, publishStatus: 'PUBLISHED', videoUrl: { not: null },
          OR: [{ title: tag }, { description: tag }] },
        orderBy: order, take: 30,
        select: { id: true, title: true, description: true, thumbnailUrl: true, creator: author },
      }),
    ]);
    const visiblePosts = posts.filter(post => hasChristmasTag(post.content)).slice(0, 12);
    const photos = visiblePosts.length ? await prisma.uploadedFile.findMany({
      where: { recordType: 'Post', recordId: { in: visiblePosts.map(post => post.id) }, deletedAt: null,
        category: 'post-image', mimeType: { in: ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif'] } },
      select: { recordId: true, url: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }) : [];
    const firstPhoto = new Map<string, string>();
    for (const photo of photos) if (photo.recordId && !firstPhoto.has(photo.recordId)) firstPhoto.set(photo.recordId, photo.url);
    res.json({
      posts: visiblePosts.map(post => ({ ...post, photoUrl: firstPhoto.get(post.id) ?? null })),
      reels: reels.filter(reel => hasChristmasTag(reel.title) || hasChristmasTag(reel.description)).slice(0, 8)
        .map(({ description: _description, ...reel }) => reel),
    });
  } catch { res.status(503).json({ error: 'Christmas posts are temporarily unavailable' }); }
}
