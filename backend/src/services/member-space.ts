import { prisma } from '../prisma';
import { verificationService } from './verification.service';

export function paidPeriod(now = new Date()) {
  return { status: 'ACTIVE', currentPeriodStart: { lte: now }, currentPeriodEnd: { gt: now } };
}

export class SpaceError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function clean(value: unknown, limit: number) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) {
    throw new SpaceError(400, 'Enter between 1 and ' + limit + ' characters.');
  }
  return value.trim();
}

export function offerInput(input: any) {
  if (!Number.isSafeInteger(input?.price) || input.price < 1 || input.price > 2147483647 ||
      typeof input.listed !== 'boolean') throw new SpaceError(400, 'Enter a positive whole coin price.');
  return { price: input.price as number, description: clean(input.description, 280), listed: input.listed as boolean };
}

function visible(viewer: string) {
  return {
    status: 'ACTIVE',
    blockedUsers: { none: { targetId: viewer } },
    blockedBy: { none: { userId: viewer } },
  };
}

async function studio(viewer: string) {
  const access = await verificationService.checkCreatorStudioAccess(viewer);
  if (!access.allowed) throw new SpaceError(403, 'Creator Studio access required.');
}

async function context(viewer: string, creatorId: string) {
  const own = viewer === creatorId;
  const creator = await prisma.user.findFirst({
    where: { id: creatorId, ...visible(viewer) },
    select: {
      username: true, creatorOffer: { select: { description: true, price: true, listed: true } },
      userSettings: { select: { privacyProfile: true, accountType: true } },
      followers: { where: { followerId: viewer }, take: 1, select: { id: true } },
    },
  });
  if (!creator) throw new SpaceError(404, 'Membership unavailable.');
  const subscription = own ? null : await prisma.creatorSubscription.findFirst({
    where: { creatorId, subscriberId: viewer, ...paidPeriod() },
    select: { currentPeriodEnd: true, autoRenew: true, price: true, tier: true },
  });
  const restricted = creator.userSettings?.privacyProfile === 'private' || creator.userSettings?.accountType === 'PRIVATE';
  const canPreview = own || (creator.creatorOffer?.listed && (!restricted || creator.followers.length > 0));
  return { own, username: creator.username, offer: canPreview ? creator.creatorOffer : null, subscription };
}

export async function space(viewer: string, creatorId: string, cursor?: string, summary = false) {
  const ctx = await context(viewer, creatorId);
  if (summary) return { available: !!(ctx.offer || ctx.subscription), member: !!ctx.subscription };
  if (ctx.own) await studio(viewer);
  if (!ctx.own && !ctx.subscription) return { ...ctx, posts: [], next: null };

  const posts = await prisma.memberUpdate.findMany({
    where: { creatorId, ...(cursor ? { id: { lt: cursor } } : {}) },
    orderBy: { id: 'desc' }, take: 11,
    select: { id: true, body: true, createdAt: true },
  });
  let metrics;
  if (ctx.own && !cursor) {
    const [members, earnings] = await Promise.all([
      prisma.creatorSubscription.count({ where: { creatorId, ...paidPeriod() } }),
      prisma.walletTransaction.aggregate({
        where: { userId: creatorId, type: 'CREATOR_EARNING', currency: 'USD', status: 'COMPLETED',
          description: 'Creator subscription earnings' },
        _sum: { amount: true },
      }),
    ]);
    metrics = { members, credited: earnings._sum.amount || 0 };
  }
  return { ...ctx, metrics, posts: posts.slice(0, 10), next: posts.length > 10 ? posts[9].id : null };
}

export async function saveOffer(viewer: string, input: unknown) {
  await studio(viewer);
  const data = offerInput(input);
  // Preview only. Never update the live billing tier or existing subscriber prices.
  return prisma.creatorOffer.upsert({
    where: { creatorId: viewer }, create: { creatorId: viewer, ...data }, update: data,
  });
}

export async function publishUpdate(viewer: string, body: unknown) {
  await studio(viewer);
  return prisma.memberUpdate.create({ data: { creatorId: viewer, body: clean(body, 4000) } });
}

async function thread(viewer: string, updateId: string) {
  const post = await prisma.memberUpdate.findUnique({ where: { id: updateId }, select: { creatorId: true } });
  if (!post) throw new SpaceError(404, 'Post unavailable.');
  const ctx = await context(viewer, post.creatorId);
  if (ctx.own) await studio(viewer);
  else if (!ctx.subscription) throw new SpaceError(403, 'Active subscription required.');
  return post.creatorId;
}

export async function comments(viewer: string, updateId: string, cursor?: string) {
  const creatorId = await thread(viewer, updateId);
  const rows = await prisma.memberComment.findMany({
    where: { updateId, author: { AND: [visible(viewer), visible(creatorId)] }, ...(cursor ? { id: { lt: cursor } } : {}) },
    select: { id: true, body: true, createdAt: true, authorId: true, author: { select: { username: true } } },
    take: 31, orderBy: { id: 'desc' },
  });
  return {
    items: rows.slice(0, 30).map(({ authorId, author, ...rest }) => ({
      ...rest, username: author.username, creator: authorId === creatorId,
      canDelete: viewer === authorId || viewer === creatorId,
    })),
    next: rows.length > 30 ? rows[29].id : null,
  };
}

export async function comment(viewer: string, updateId: string, body: unknown) {
  await thread(viewer, updateId);
  return prisma.memberComment.create({ data: { updateId, authorId: viewer, body: clean(body, 600) }, select: { id: true } });
}

export async function remove(viewer: string, id: string, kind: 'post' | 'comment') {
  const result = kind === 'post'
    ? await prisma.memberUpdate.deleteMany({ where: { id, creatorId: viewer } })
    : await prisma.memberComment.deleteMany({ where: { id, OR: [{ authorId: viewer }, { update: { creatorId: viewer } }] } });
  if (!result.count) throw new SpaceError(404, 'Item unavailable.');
  return { deleted: true };
}
