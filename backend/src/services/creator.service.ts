import { prisma } from '../prisma';
import { BADGE_USER_SELECT, enrichPublicUser } from './public-verification';

/**
 * CreatorService
 *
 * Aggregates REAL creator metrics from existing VANTA tables (Post, Follow,
 * LiveStream, GiftTransaction, Wallet). It does NOT introduce a new wallet,
 * user model, or coin system — every value is read from data the platform
 * already stores. Metrics that the backend genuinely cannot supply are simply
 * omitted rather than fabricated.
 *
 * All aggregation is scoped to a single userId that the controller resolves
 * from the authenticated session, so a user can only read their own stats.
 */

export interface CreatorStats {
  // Identity (lets the Studio header render the verified handle from the DB)
  username: string;
  fullName: string | null;
  avatar: string | null;
  verified: boolean;
  role: string;

  // Audience
  totalFollowers: number;
  totalFollowing: number;

  // Content counts
  totalPosts: number;
  totalReels: number;
  totalLiveSessions: number;

  // Engagement (all-time, aggregated from the creator's own content)
  totalViews: number;
  totalLikes: number;
  totalComments: number;
  totalShares: number;
  totalSaves: number;

  // Monetization (reuses the existing wallet/earnings system)
  giftsReceived: number;
  giftTransactions: number;
  giftCoinValue: number;
  liveGiftsReceived: number;
  liveGiftCoinValue: number;
  coins: number;
  earnings: number;
  earningsBalance: number;
}

export interface CreatorContentItem {
  id: string;
  type: 'post' | 'reel';
  title: string;
  mediaUrl: string | null;
  views: number;
  likes: number;
  comments: number;
  saves: number;
  shares: number;
  createdAt: string;
}

// Keep the same eligible content predicates for totals and per-item metrics.
export const publishedPostWhere = (userId: string) => ({ authorId: userId, moderationRemovedAt: null });
export const publishedReelWhere = (userId: string) => ({ creatorId: userId, moderationRemovedAt: null, publishStatus: 'PUBLISHED', videoUrl: { not: null } });
export const hostedLiveWhere = (userId: string) => ({ hostId: userId, moderationRemovedAt: null, status: { in: ['LIVE', 'ENDED'] } });

export async function getReceivedGiftMetrics(userId: string) {
  const where = { receiverId: userId, status: 'COMPLETED' };
  const [all, live] = await Promise.all([
    prisma.giftTransaction.aggregate({ where, _count: { _all: true }, _sum: { quantity: true, amount: true } }),
    prisma.giftTransaction.aggregate({ where: { ...where, streamId: { not: null } }, _sum: { quantity: true, amount: true } }),
  ]);
  return { giftsReceived: all._sum.quantity ?? 0, giftTransactions: all._count._all,
    giftCoinValue: all._sum.amount ?? 0, liveGiftsReceived: live._sum.quantity ?? 0,
    liveGiftCoinValue: live._sum.amount ?? 0 };
}

export class CreatorService {
  async getCreatorStats(userId: string): Promise<CreatorStats> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        username: true, fullName: true, avatar: true, verified: true, role: true, profile: { select: { avatarUrl: true } },
        ...BADGE_USER_SELECT, coins: true, earnings: true,
        wallet: { select: { coinBalance: true, earningsBalance: true, lifetimeEarnings: true } },
        _count: { select: { followers: true, following: true } },
      },
    });
    if (!user) throw new Error('User not found');
    const post = publishedPostWhere(userId), video = publishedReelWhere(userId);
    const [posts, reels, postLikes, reelLikes, postComments, reelComments, postSaves, reelSaves, reelShares, totalLiveSessions, gifts] = await Promise.all([
      prisma.post.aggregate({ where: post, _count: { _all: true }, _sum: { views: true, shareCount: true } }),
      prisma.video.aggregate({ where: video, _count: { _all: true }, _sum: { views: true } }),
      prisma.postLike.count({ where: { post } }),
      prisma.videoLike.count({ where: { video } }),
      prisma.postComment.count({ where: { post, moderationRemovedAt: null } }),
      prisma.videoComment.count({ where: { video, moderationRemovedAt: null } }),
      prisma.postSave.count({ where: { post } }),
      prisma.videoSave.count({ where: { video } }),
      prisma.reelShare.count({ where: { video } }),
      prisma.liveStream.count({ where: hostedLiveWhere(userId) }),
      getReceivedGiftMetrics(userId),
    ]);
    return {
      username: user.username, fullName: user.fullName, avatar: user.profile?.avatarUrl || user.avatar,
      verified: enrichPublicUser(user).verified, role: user.role,
      totalFollowers: user._count.followers, totalFollowing: user._count.following,
      totalPosts: posts._count._all, totalReels: reels._count._all, totalLiveSessions,
      totalViews: (posts._sum.views ?? 0) + (reels._sum.views ?? 0),
      totalLikes: postLikes + reelLikes, totalComments: postComments + reelComments,
      totalSaves: postSaves + reelSaves, totalShares: (posts._sum.shareCount ?? 0) + reelShares,
      ...gifts,
      coins: user.wallet?.coinBalance ?? user.coins ?? 0,
      earnings: user.wallet?.lifetimeEarnings ?? user.earnings ?? 0,
      earningsBalance: user.wallet?.earningsBalance ?? 0,
    };
  }

  async getCreatorContent(userId: string, limit = 20): Promise<CreatorContentItem[]> {
    // Bound each query independently, then merge by date (with deterministic tie
    // ordering). No historical full-table scan and no invented empty fallback.
    const [posts, reels] = await Promise.all([
      prisma.post.findMany({
        where: publishedPostWhere(userId),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit,
        select: { id: true, content: true, mediaUrl: true, views: true, shareCount: true, createdAt: true,
          _count: { select: { likes: true, comments: { where: { moderationRemovedAt: null } }, saves: true } } },
      }),
      prisma.video.findMany({
        where: publishedReelWhere(userId),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit,
        select: { id: true, title: true, description: true, videoUrl: true, views: true, createdAt: true,
          _count: { select: { likes: true, comments: { where: { moderationRemovedAt: null } }, saves: true, shares: true } } },
      }),
    ]);
    const items: CreatorContentItem[] = [
      ...posts.map(post => ({ id: post.id, type: 'post' as const, title: post.content.slice(0, 120) || 'Untitled post',
        mediaUrl: post.mediaUrl, views: post.views, likes: post._count.likes, comments: post._count.comments,
        saves: post._count.saves, shares: post.shareCount, createdAt: post.createdAt.toISOString() })),
      ...reels.map(reel => ({ id: reel.id, type: 'reel' as const, title: (reel.title || reel.description || 'Untitled reel').slice(0, 120),
        mediaUrl: reel.videoUrl, views: reel.views, likes: reel._count.likes, comments: reel._count.comments,
        saves: reel._count.saves, shares: reel._count.shares, createdAt: reel.createdAt.toISOString() })),
    ];
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id) || a.type.localeCompare(b.type)).slice(0, limit);
  }
}

export const creatorService = new CreatorService();
