import { randomUUID } from 'node:crypto';
import type { Prisma, SubscriptionPlan } from '@prisma/client';
import { prisma } from '../prisma';
import { appendAuditLog } from '../security/auditLog';
import { lockBadgePlan, validBadgePlanTerms, toBadgePurchasePlan } from './badge-plan-catalog.service';

type Actor = { userId: string; ipAddress?: string };

function validate(input: Record<string, unknown>) {
  if (!input || typeof input.name !== 'string' || typeof input.durationMonths !== 'number'
    || typeof input.price !== 'number' || typeof input.badgeType !== 'string'
    || typeof input.isActive !== 'boolean'
    || (input.currency !== undefined && input.currency !== 'USD')
    || (input.description !== undefined && input.description !== null && typeof input.description !== 'string')) {
    throw new Error('Name, duration, USD price, badge type and availability are required.');
  }
  const name = input.name.trim();
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  if (description.length > 2000) throw new Error('Description must be 2,000 characters or fewer.');
  const data = { name, durationMonths: input.durationMonths, price: input.price, badgeType: input.badgeType,
    currency: 'USD', description: description || null, isActive: input.isActive, catalogManaged: true };
  if (!validBadgePlanTerms(data)) throw new Error('Choose a matching BLUE or GOLD badge, a valid name, 1–120 whole months and a positive USD price with at most two decimals.');
  return data;
}

async function existing(tx: Prisma.TransactionClient, id: string) {
  const row = await lockBadgePlan(tx, id);
  if (!row || row.archivedAt) throw new Error('Plan not found.');
  return row;
}

async function hasReferences(tx: Prisma.TransactionClient, id: string): Promise<boolean> {
  const counts = await Promise.all([
    tx.verificationPurchase.count({ where: { planId: id } }),
    tx.creatorMembership.count({ where: { planId: id } }),
    tx.cryptoPayment.count({ where: { planId: id } }),
    tx.verificationBadge.count({ where: { planId: id } }),
  ]);
  return counts.some(count => count > 0);
}

function publicAdminRow(row: SubscriptionPlan) {
  return { ...row, isActive: !!toBadgePurchasePlan(row), needsReview: !row.catalogManaged || !validBadgePlanTerms(row) };
}

async function audit(tx: Prisma.TransactionClient, actor: Actor, action: string, before: SubscriptionPlan | null, after: SubscriptionPlan) {
  await appendAuditLog(tx, {
    ...actor, action, severity: 'INFO',
    metadata: { planId: after.id, before, after },
  });
}

export async function listAdminBadgePlans() {
  const rows = await prisma.subscriptionPlan.findMany({ where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });
  return rows.map(publicAdminRow);
}

export async function saveAdminBadgePlan(input: Record<string, unknown>, actor: Actor) {
  const data = validate(input);
  if (input.id !== undefined && (typeof input.id !== 'string' || !input.id.trim())) throw new Error('Invalid plan id.');
  const id = typeof input.id === 'string' ? input.id : null;
  return prisma.$transaction(async tx => {
    const before = id ? await existing(tx, id) : null;
    // An already-issued order must always fulfill with the exact contracted
    // amount, duration and badge, even if the admin disables the plan later.
    if (before && (before.badgeType !== data.badgeType || before.durationMonths !== data.durationMonths
      || before.price !== data.price || before.currency !== data.currency) && await hasReferences(tx, before.id)) {
      throw new Error('This plan has purchase or entitlement history. Disable it and create a new plan to change its price, duration or badge.');
    }
    const after = before
      ? await tx.subscriptionPlan.update({ where: { id: before.id }, data })
      : await tx.subscriptionPlan.create({ data: { id: randomUUID(), ...data } });
    await audit(tx, actor, before ? 'VERIFICATION_PLAN_UPDATED' : 'VERIFICATION_PLAN_CREATED', before, after);
    return publicAdminRow(after);
  });
}

export async function setAdminBadgePlanActive(id: string, active: unknown, actor: Actor) {
  if (typeof active !== 'boolean') throw new Error('Availability must be true or false.');
  return prisma.$transaction(async tx => {
    const before = await existing(tx, id);
    if (active && (!before.catalogManaged || !validBadgePlanTerms(before))) {
      throw new Error('Review and save this plan with valid badge details before enabling it.');
    }
    const after = await tx.subscriptionPlan.update({ where: { id }, data: { isActive: active } });
    await audit(tx, actor, active ? 'VERIFICATION_PLAN_ENABLED' : 'VERIFICATION_PLAN_DISABLED', before, after);
    return publicAdminRow(after);
  });
}

/** The user-facing Delete action archives rather than cascading through paid
 * purchases, memberships, crypto payments or badges. IDs remain reserved. */
export async function archiveAdminBadgePlan(id: string, actor: Actor) {
  return prisma.$transaction(async tx => {
    const before = await existing(tx, id);
    const after = await tx.subscriptionPlan.update({ where: { id }, data: { isActive: false, archivedAt: new Date() } });
    await audit(tx, actor, 'VERIFICATION_PLAN_ARCHIVED', before, after);
    return { id: after.id, deleted: true };
  });
}
