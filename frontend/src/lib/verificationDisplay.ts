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
