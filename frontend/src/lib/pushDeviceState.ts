export type NativePushState = { token: string | null; permission: 'granted' | 'denied' | 'default' };
export const EMPTY_NATIVE_PUSH: NativePushState = { token: null, permission: 'default' };

export function parseNativePushState(value: unknown): NativePushState {
  if (!value || typeof value !== 'object') return EMPTY_NATIVE_PUSH;
  const input = value as { token?: unknown; permission?: unknown };
  return {
    token: typeof input.token === 'string' && input.token.length >= 20 ? input.token : null,
    permission: input.permission === 'granted' || input.permission === 'denied' ? input.permission : 'default',
  };
}

export function sameNativePushState(a: NativePushState, b: NativePushState): boolean {
  return a.token === b.token && a.permission === b.permission;
}

export function devicePushPreferenceKey(userId: string): string {
  return 'vanta_device_push_disabled:' + userId;
}

export function getDevicePushDisabled(userId: string): boolean {
  try { return localStorage.getItem(devicePushPreferenceKey(userId)) === '1'; } catch { return false; }
}

export function setDevicePushDisabled(userId: string, disabled: boolean): boolean {
  try {
    if (disabled) localStorage.setItem(devicePushPreferenceKey(userId), '1');
    else localStorage.removeItem(devicePushPreferenceKey(userId));
    return true;
  } catch { return false; }
}
