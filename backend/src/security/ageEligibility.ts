// Adult eligibility uses UTC calendar dates, never the client clock or mutable profile age.
export const MINIMUM_ACCOUNT_AGE = 18;
export type AgeEligibility = 'adult' | 'underage' | 'required';

export function adultBirthDateCutoff(now = new Date()): Date {
  const year = now.getUTCFullYear() - MINIMUM_ACCOUNT_AGE;
  const month = now.getUTCMonth();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(now.getUTCDate(), lastDay)));
}

export function parseBirthDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value ||
      date > new Date() || date.getUTCFullYear() < 1900) return null;
  return date;
}

export function ageEligibility(dateOfBirth: Date | null | undefined, now = new Date()): AgeEligibility {
  if (!(dateOfBirth instanceof Date) || !Number.isFinite(dateOfBirth.getTime()) ||
      dateOfBirth > now || dateOfBirth.getUTCFullYear() < 1900) return 'required';
  return dateOfBirth.toISOString().slice(0, 10) <= adultBirthDateCutoff(now).toISOString().slice(0, 10) ? 'adult' : 'underage';
}

// Restricted users may see their own eligibility, sign out, request privacy
// export/deletion, or make a one-time declaration if no birth date is recorded.
export function isAgeRecoveryRequest(method: string, url: string, eligibility: AgeEligibility): boolean {
  const path = url.split('?')[0].split('#')[0].replace(/\/$/, '');
  const key = method.toUpperCase() + ' ' + path;
  return ['GET /api/auth/me', 'POST /api/auth/logout', 'POST /api/auth/data/export', 'POST /api/auth/account/deletion'].includes(key) ||
    (eligibility === 'required' && key === 'POST /api/auth/age-declaration') ||
    (eligibility === 'underage' && ['GET /api/auth/age-review', 'POST /api/auth/age-review', 'POST /api/auth/age-review/evidence-copy'].includes(key));
}
