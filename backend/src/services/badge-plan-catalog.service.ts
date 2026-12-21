import type { Prisma, SubscriptionPlan } from '@prisma/client';
import { prisma } from '../prisma';
import type { VerifiedBadgePlan } from '../config/verification-badge.config';

export const AVAILABLE_BADGE_PLAN_WHERE = { isActive: true, catalogManaged: true, archivedAt: null } as const;

export function validBadgePlanTerms(plan: {
  name: string; badgeType: string; durationMonths: number; price: number; currency: string;
}): boolean {
  const cents = Math.round(plan.price * 100);
  const namedBlue = /\bblue\b/i.test(plan.name);
  const namedGold = /\bgold\b/i.test(plan.name);
  return typeof plan.name === 'string' && plan.name.trim().length > 0 && plan.name.length <= 120
    && (plan.badgeType === 'BLUE' || plan.badgeType === 'GOLD')
    && !(namedBlue && plan.badgeType !== 'BLUE') && !(namedGold && plan.badgeType !== 'GOLD')
    && Number.isInteger(plan.durationMonths) && plan.durationMonths >= 1 && plan.durationMonths <= 120
    && plan.currency === 'USD' && Number.isSafeInteger(cents) && cents > 0 && cents <= 100_000_000
    && Math.abs(cents / 100 - plan.price) < 1e-8;
}

export function parsePlanBenefits(value: string | null): string[] {
  try {
    const parsed: unknown = value ? JSON.parse(value) : [];
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function toBadgePurchasePlan(plan: SubscriptionPlan): VerifiedBadgePlan | null {
  if (!plan.catalogManaged || !plan.isActive || plan.archivedAt || !validBadgePlanTerms(plan)) return null;
  return {
    id: plan.id, name: plan.name, badgeType: plan.badgeType as 'BLUE' | 'GOLD',
    durationMonths: plan.durationMonths,
    durationLabel: plan.durationMonths === 12 ? '1 year' : `${plan.durationMonths} month${plan.durationMonths === 1 ? '' : 's'}`,
    priceUSD: plan.price, description: plan.description || '', benefits: parsePlanBenefits(plan.benefits),
    sortOrder: plan.sortOrder,
  };
}

export async function listAvailableBadgePlans() {
  const rows = await prisma.subscriptionPlan.findMany({
    where: AVAILABLE_BADGE_PLAN_WHERE,
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
  });
  return rows.filter(row => toBadgePurchasePlan(row) !== null);
}

/** Lock the same row for management mutations and every new purchase.
 * This makes a disable/edit linearize before or after order creation, never during it.
 */
export async function lockBadgePlan(tx: Prisma.TransactionClient, id: string): Promise<SubscriptionPlan | null> {
  await tx.$queryRaw`SELECT "id" FROM "SubscriptionPlan" WHERE "id" = ${id} FOR UPDATE`;
  return tx.subscriptionPlan.findUnique({ where: { id } });
}

export async function requirePurchasableBadgePlan(tx: Prisma.TransactionClient, id: unknown): Promise<VerifiedBadgePlan> {
  if (typeof id !== 'string' || !id.trim()) throw new Error('Invalid verification plan');
  const row = await lockBadgePlan(tx, id);
  if (!row) throw new Error('Invalid verification plan');
  const plan = toBadgePurchasePlan(row);
  if (!plan) throw new Error('This verification plan is temporarily unavailable. Please try again later.');
  return plan;
}
