import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EMPTY_NATIVE_PUSH, parseNativePushState, sameNativePushState, getDevicePushDisabled, setDevicePushDisabled } from './pushDeviceState';

afterEach(() => vi.unstubAllGlobals());

describe('native notification state', () => {
  const token = 'native-token-for-testing-only';
  it('requires explicit Android permission and a valid token', () => {
    expect(parseNativePushState({ token })).toEqual({ token, permission: 'default' });
    expect(parseNativePushState({ token: 'bad', permission: 'granted' })).toEqual({ token: null, permission: 'granted' });
    expect(parseNativePushState(null)).toEqual(EMPTY_NATIVE_PUSH);
    expect(parseNativePushState({ token, permission: 'denied' })).toEqual({ token, permission: 'denied' });
  });
  it('treats repeated token events as identical, but detects permission changes and rotations', () => {
    const initial = parseNativePushState({ token, permission: 'granted' });
    expect(sameNativePushState(initial, parseNativePushState({ token, permission: 'granted' }))).toBe(true);
    expect(sameNativePushState(initial, parseNativePushState({ token, permission: 'denied' }))).toBe(false);
    expect(sameNativePushState(initial, parseNativePushState({ token: token + '2', permission: 'granted' }))).toBe(false);
  });
  it('negotiates native calls only from explicit capability and detects upgrades', () => {
    const legacy = parseNativePushState({ token, permission: 'granted' });
    const upgraded = parseNativePushState({ token, permission: 'granted', nativeCalls: true });
    expect(upgraded.nativeCalls).toBe(true);
    expect(parseNativePushState({ token, nativeCalls: 'true' }).nativeCalls).toBeUndefined();
    expect(sameNativePushState(legacy, upgraded)).toBe(false);
    expect(sameNativePushState(upgraded, { ...upgraded })).toBe(true);
  });
  it('distinguishes native persisted owner mode and the stronger receive-path capability', () => {
    const old = parseNativePushState({token,ownerAwarePush:true});
    const next = parseNativePushState({token,ownerAwarePush:true,ownerSafeDelivery:true,managedOwnerMode:true});
    expect(old.ownerSafeDelivery).toBeUndefined();
    expect(next.ownerSafeDelivery).toBe(true);
    expect(next.managedOwnerMode).toBe(true);
    expect(sameNativePushState(old,next)).toBe(false);
  });
  it('negotiates explicit permission prompting only on updated Android builds', () => {
    const legacy = parseNativePushState({ token, permission: 'default' });
    const updated = parseNativePushState({ token, permission: 'default', permissionPrompt: true });
    expect(updated.permissionPrompt).toBe(true);
    expect(parseNativePushState({ token, permissionPrompt: 'true' }).permissionPrompt).toBeUndefined();
    expect(sameNativePushState(legacy, updated)).toBe(false);
  });
  it('persists opt-out per account, including across reads, and supports explicit re-enable', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value), removeItem: (key: string) => data.delete(key) });
    expect(getDevicePushDisabled('first')).toBe(false);
    expect(setDevicePushDisabled('first', true)).toBe(true);
    expect(getDevicePushDisabled('first')).toBe(true);
    expect(getDevicePushDisabled('second')).toBe(false);
    expect(setDevicePushDisabled('first', false)).toBe(true);
    expect(getDevicePushDisabled('first')).toBe(false);
  });
  it('does not falsely confirm preference persistence when storage fails', () => {
    vi.stubGlobal('localStorage', { setItem: () => { throw new Error('unavailable'); } });
    expect(setDevicePushDisabled('first', true)).toBe(false);
  });
  it('keeps native registration, UI feedback and server confirmation contracts', () => {
    const provider = readFileSync(resolve(process.cwd(), 'src/context/PushContext.tsx'), 'utf8');
    const page = readFileSync(resolve(process.cwd(), 'src/app/settings/notifications/page.tsx'), 'utf8');
    expect(provider).toContain('if (operation.current)');
    expect(provider).toContain('if (!device?.isActive)');
    expect(provider).toContain('getDevicePushDisabled(userId)');
    expect(provider).not.toContain("previous.token === native.token && intent === 'passive'");
    expect(provider).toContain("if (native.permission === 'denied')");
    expect(page).toContain("push.status === 'enabled' && push.permission === 'granted' && Boolean(push.deviceId)");
    expect(page).not.toContain("toast.success('Push enabled'");
    expect(page).toContain('result.preferences?.[key]');
  });
});
