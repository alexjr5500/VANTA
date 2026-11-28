import { prisma } from '../prisma';

// Claim only entitlements still overdue at write time. A concurrent renewal
// cannot be overwritten by a stale sweep, and only the winner records history.
export async function expireDueBadge(userId: string, now: Date): Promise<boolean> {
  return prisma.$transaction(async tx => {
    const badge = await tx.verificationBadge.findUnique({ where: { userId } });
    if (!badge || badge.status !== 'ACTIVE' || !badge.expiresAt || badge.expiresAt > now) return false;
    const claimed = await tx.verificationBadge.updateMany({
      where: { id: badge.id, status: 'ACTIVE', expiresAt: { lte: now } },
      data: { status: 'EXPIRED', updatedAt: now },
    });
    if (claimed.count !== 1) return false;
    await tx.user.updateMany({ where: { id: userId, verified: true }, data: { verified: false } });
    await tx.verificationHistory.create({ data: {
      userId, action: 'BADGE_EXPIRED',
      details: JSON.stringify({ badgeType: badge.badgeType, expiredAt: badge.expiresAt.toISOString() }),
    } });
    return true;
  });
}

export async function expireDueMembership(userId: string, now: Date): Promise<boolean> {
  return prisma.$transaction(async tx => {
    const claimed = await tx.creatorMembership.updateMany({
      where: { userId, status: 'ACTIVE', endDate: { lte: now } },
      data: { status: 'EXPIRED', updatedAt: now },
    });
    if (claimed.count !== 1) return false;
    await tx.verificationHistory.create({ data: {
      userId, action: 'CREATOR_MEMBERSHIP_EXPIRED',
      details: JSON.stringify({ expiredAt: now.toISOString() }),
    } });
    return true;
  });
}

export async function sweepDueBadges(now = new Date()): Promise<number> {
  const rows = await prisma.verificationBadge.findMany({
    where: { status: 'ACTIVE', expiresAt: { lte: now } },
    select: { userId: true, badgeType: true },
  });
  let count = 0;
  for (const row of rows) {
    if (await expireDueBadge(row.userId, now)) {
      count++;
      if (row.badgeType === 'GOLD') await expireDueMembership(row.userId, now);
    }
  }
  return count;
}
