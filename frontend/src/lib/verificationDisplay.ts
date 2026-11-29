import type { VerificationStatus } from './verificationApi';

export function activeBadgeType(status: VerificationStatus | null): 'BLUE' | 'GOLD' | null {
  return status?.badgeStatus === 'ACTIVE' && (status.badgeType === 'BLUE' || status.badgeType === 'GOLD') ? status.badgeType : null;
}
export function verificationWords(value: string): string {
  return value.toLowerCase().replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
}
export function membershipLabel(status: VerificationStatus): string {
  return status.membershipStatus ? verificationWords(status.membershipStatus) : 'No active subscription';
}
export function verificationHistoryLabel(value: string): string {
  return /^PLAN_ASSIGNED_/i.test(value) ? 'Badge plan assigned: ' + verificationWords(value.replace(/^PLAN_ASSIGNED_/i, '')) : verificationWords(value);
}

/** UI eligibility only. The checkout backend remains authoritative. */
export function canSelectBadgePlan(status: VerificationStatus | null, tier: 'BLUE' | 'GOLD', gift = false): boolean {
  if (gift) return true;
  if (!status || status.badgeStatus === 'SUSPENDED') return false;
  const active = activeBadgeType(status);
  return !active || (active === 'BLUE' && tier === 'GOLD');
}
