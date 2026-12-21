import type { AdmissionStatus } from './monetizationAdmission';

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function nonnegative(value: unknown, whole = false): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 &&
    (!whole || Number.isSafeInteger(value)) ? value : null;
}

/** Only authenticated wallet fields may supply money or coin balances.
 * Creator analytics and legacy User.coins/earnings are not financial fallbacks.
 */
export function creatorMonetizationMetrics(wallet: unknown, creatorResponse: unknown) {
  const w = record(wallet);
  const stats = record(record(creatorResponse).stats);
  return {
    recordedEarnings: nonnegative(w.earningsBalance),
    lifetimeEarnings: nonnegative(w.lifetimeEarnings),
    totalCoins: nonnegative(w.coinBalance, true),
    availableCoins: nonnegative(w.availableCoins, true),
    giftsReceived: nonnegative(stats.giftsReceived, true),
    frozen: typeof w.isFrozen === 'boolean' ? w.isFrozen : null,
  };
}

export function displayMonetizationValue(value: number | null, kind: 'usd' | 'count'): string {
  if (value === null || !Number.isFinite(value) || value < 0) return 'Unavailable';
  return kind === 'usd'
    ? value.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
    : value.toLocaleString('en-US');
}

/** Global admission is a necessary but not sufficient condition for new activity. */
export function creatorAdmissionSummary(status: AdmissionStatus, frozen: boolean | null) {
  if (status === 'paused') return { title: 'New monetization paused', detail: 'Existing balances, history and recovery remain accessible.' };
  if (status === 'checking') return { title: 'Checking availability', detail: 'New monetary activity has not been verified.' };
  if (status === 'unavailable') return { title: 'Availability unverified', detail: 'Refresh to check whether new monetary activity is permitted.' };
  if (frozen === true) return { title: 'Wallet restricted', detail: 'New activity may be restricted. Review your wallet status in Balance.' };
  if (frozen !== false) return { title: 'Wallet status unverified', detail: 'The global pause is off, but wallet status could not be verified.' };
  return { title: 'Global pause is off', detail: 'Each monetization feature still requires its own eligibility, payment and security checks.' };
}
