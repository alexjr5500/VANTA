import { describe, expect, it } from 'vitest';
import { activeBadgeType, membershipLabel, verificationHistoryLabel, canSelectBadgePlan } from './verificationDisplay';
import type { VerificationStatus } from './verificationApi';

const status = (overrides: Partial<VerificationStatus> = {}): VerificationStatus => ({
  hasBlueBadge: false, hasGoldBadge: true, badgeType: 'GOLD', badgeStatus: 'ACTIVE',
  membershipStatus: null, membershipPlan: null, expiryDate: null, renewalDate: null, autoRenew: false,
  lastBadgeType: 'GOLD', lastBadgeExpiryDate: null, canAccessCreatorStudio: true,
  subscriptionEndDate: null, verificationExpiryDate: '2027-11-28T00:00:00Z', plan: null, purchaseReference: null,
  ...overrides,
});
describe('verification display', () => {
  it('does not confuse an active granted badge with a paid subscription', () => {
    const granted = status();
    expect(activeBadgeType(granted)).toBe('GOLD');
    expect(membershipLabel(granted)).toBe('No active subscription');
  });
  it('never presents expired, revoked or suspended badges as active', () => {
    for (const badgeStatus of ['EXPIRED', 'REVOKED', 'SUSPENDED'] as const) expect(activeBadgeType(status({ badgeStatus }))).toBeNull();
  });
  it('retains the active subscription label independently of badge tier', () => {
    expect(activeBadgeType(status({ badgeType: 'BLUE', hasGoldBadge: false, hasBlueBadge: true }))).toBe('BLUE');
    expect(membershipLabel(status({ membershipStatus: 'ACTIVE' }))).toBe('Active');
  });
  it('formats internal plan events in readable language', () => {
    expect(verificationHistoryLabel('PLAN_ASSIGNED_GOLD_1_YEAR')).toBe('Badge plan assigned: Gold 1 year');
  });
});

describe('badge plan selection', () => {
  it('does not allow duplicate or downgrade self-purchases', () => {
    expect(canSelectBadgePlan(status(), 'GOLD')).toBe(false);
    expect(canSelectBadgePlan(status(), 'BLUE')).toBe(false);
    expect(canSelectBadgePlan(status({ badgeType: 'BLUE' }), 'BLUE')).toBe(false);
    expect(canSelectBadgePlan(status({ badgeType: 'BLUE' }), 'GOLD')).toBe(true);
  });
  it('fails closed without status or while suspended, but retains gifts', () => {
    expect(canSelectBadgePlan(null, 'BLUE')).toBe(false);
    expect(canSelectBadgePlan(status({ badgeStatus: 'SUSPENDED' }), 'GOLD')).toBe(false);
    expect(canSelectBadgePlan(status({ badgeStatus: 'EXPIRED', badgeType: 'NONE' }), 'GOLD')).toBe(true);
    expect(canSelectBadgePlan(status(), 'BLUE', true)).toBe(true);
  });
});
