import { createHash, randomBytes } from 'node:crypto';
import { ageEligibility } from './ageEligibility';

export const MAX_DEVICE_ACCOUNTS = 5;
export const DEVICE_ROSTER_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

export class DeviceAccountError extends Error {
  constructor(public readonly code: 'UNAUTHORIZED' | 'REAUTHENTICATE' | 'LIMIT' | 'DUPLICATE' | 'CONFLICT') {
    super(code);
    this.name = 'DeviceAccountError';
  }
}

export function createDeviceRosterSecret(): string {
  return randomBytes(32).toString('hex');
}

export function hashDeviceRosterSecret(secret: unknown): string {
  if (typeof secret !== 'string' || !/^[a-f0-9]{64}$/.test(secret)) {
    throw new DeviceAccountError('UNAUTHORIZED');
  }
  return createHash('sha256').update('vanta-device-roster-v1:').update(secret).digest('hex');
}

export type SwitchableSession = {
  userId: string;
  refreshToken: string | null;
  refreshExpiresAt: Date | null;
  user: { id: string; status: string; role: string; dateOfBirth: Date | null };
};

export function isSwitchableSession(session: SwitchableSession, now: Date): boolean {
  // Explicit allowlist: privileged staff sessions must sign in normally
  // until the separate administrator MFA and threat model are reviewed.
  return session.userId === session.user.id &&
    session.user.status === 'ACTIVE' &&
    ['USER', 'CREATOR'].includes(session.user.role) &&
    ageEligibility(session.user.dateOfBirth, now) === 'adult' &&
    Boolean(session.refreshToken) &&
    session.refreshExpiresAt instanceof Date &&
    session.refreshExpiresAt > now;
}

export function assertRosterCapacity(members: readonly { userId: string }[], candidateId: string): void {
  if (members.some(member => member.userId === candidateId)) throw new DeviceAccountError('DUPLICATE');
  if (members.length >= MAX_DEVICE_ACCOUNTS) throw new DeviceAccountError('LIMIT');
}

// The server allowlist is authoritative, independent of the browser build.
export function isDeviceAccountPilotId(id: string | null | undefined, csv = process.env.DEVICE_ACCOUNT_SWITCH_PILOT_IDS || ''): boolean {
  return Boolean(id && csv.split(',').map(value => value.trim()).filter(Boolean).includes(id));
}
