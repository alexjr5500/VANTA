import { describe, expect, test } from '@jest/globals';
import { assertRosterCapacity, createDeviceRosterSecret, hashDeviceRosterSecret, isSwitchableSession } from '../security/deviceAccountPolicy';

const now = new Date('2026-12-15T00:00:00Z');
const valid = {
  userId: 'owner', refreshToken: 'refresh', refreshExpiresAt: new Date('2026-12-16T00:00:00Z'),
  user: { id: 'owner', status: 'ACTIVE', role: 'USER', dateOfBirth: new Date('2000-01-01T00:00:00Z') },
};

describe('device account security policy', () => {
  test('uses high-entropy opaque secrets and persists only a digest', () => {
    const a = createDeviceRosterSecret();
    const b = createDeviceRosterSecret();
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(a).not.toBe(b);
    expect(hashDeviceRosterSecret(a)).not.toBe(a);
    expect(hashDeviceRosterSecret(a)).toBe(hashDeviceRosterSecret(a));
    expect(hashDeviceRosterSecret(a)).not.toBe(hashDeviceRosterSecret(b));
    expect(() => hashDeviceRosterSecret('device-id')).toThrow('UNAUTHORIZED');
  });

  test('requires active adult ordinary account and an unexpired matching session', () => {
    expect(isSwitchableSession(valid, now)).toBe(true);
    expect(isSwitchableSession({ ...valid, user: { ...valid.user, role: 'CREATOR' } }, now)).toBe(true);
    for (const status of ['BANNED', 'SUSPENDED', 'DEACTIVATED', 'SCHEDULED_FOR_DELETION']) {
      expect(isSwitchableSession({ ...valid, user: { ...valid.user, status } }, now)).toBe(false);
    }
    for (const role of ['ADMIN', 'CEO', 'SUPER_ADMIN', 'MODERATOR', 'unknown']) {
      expect(isSwitchableSession({ ...valid, user: { ...valid.user, role } }, now)).toBe(false);
    }
    expect(isSwitchableSession({ ...valid, userId: 'other' }, now)).toBe(false);
    expect(isSwitchableSession({ ...valid, user: { ...valid.user, dateOfBirth: null } }, now)).toBe(false);
    expect(isSwitchableSession({ ...valid, user: { ...valid.user, dateOfBirth: new Date('2012-01-01') } }, now)).toBe(false);
    expect(isSwitchableSession({ ...valid, refreshExpiresAt: now }, now)).toBe(false);
    expect(isSwitchableSession({ ...valid, refreshToken: null }, now)).toBe(false);
  });

  test('rejects duplicates and enforces five accounts', () => {
    const members = Array.from({ length: 5 }, (_, i) => ({ userId: String(i) }));
    expect(() => assertRosterCapacity(members.slice(0, 4), '4')).not.toThrow();
    expect(() => assertRosterCapacity(members, '5')).toThrow('LIMIT');
    expect(() => assertRosterCapacity(members, '0')).toThrow('DUPLICATE');
  });
});
