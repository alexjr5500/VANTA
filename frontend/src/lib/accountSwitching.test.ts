import { describe, expect, it } from 'vitest';
import { accountRoster, canAddDeviceAccount, shouldCancelAccountHold, MAX_DEVICE_ACCOUNTS } from './accountSwitching';

describe('account switching presentation contract', () => {
  it('puts the active account first, deduplicates, and bounds the roster', () => {
    const accounts = Array.from({ length: 8 }, (_, i) => ({ id: String(i), username: 'user' + i }));
    const result = accountRoster([accounts[0], ...accounts], '7');
    expect(result.map(account => account.id)).toEqual(['7', '0', '1', '2', '3']);
    expect(result).toHaveLength(MAX_DEVICE_ACCOUNTS);
  });
  it('does not forward credential or wallet fields to the switcher', () => {
    const account = { id: 'a', username: 'alex', refreshToken: 'private', token: 'private', coins: 100, avatarUrl: 'https://example.invalid/avatar.png' };
    const [display] = accountRoster([account], 'a');
    expect(display).not.toHaveProperty('token');
    expect(display).not.toHaveProperty('refreshToken');
    expect(display).not.toHaveProperty('coins');
    expect(display.avatarUrl).toBe('https://example.invalid/avatar.png');
  });
  it('requires a known active account and enforces the presentation limit', () => {
    expect(canAddDeviceAccount([], 'a')).toBe(false);
    expect(canAddDeviceAccount([{ id: 'a', username: 'alex' }], 'a')).toBe(true);
    expect(canAddDeviceAccount(Array.from({ length: 5 }, (_, i) => ({ id: String(i), username: 'user' + i })), '0')).toBe(false);
  });
  it('allows minor touch jitter but cancels a drag', () => {
    expect(shouldCancelAccountHold(0, 0, 3, 4)).toBe(false);
    expect(shouldCancelAccountHold(0, 0, 10, 0)).toBe(false);
    expect(shouldCancelAccountHold(0, 0, 10, 10)).toBe(true);
  });
});
