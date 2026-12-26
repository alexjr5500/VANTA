export type NativePushState = { token: string | null; permission: 'granted' | 'denied' | 'default'; permissionPrompt?: true; nativeCalls?: true; ownerAwarePush?: true; ownerSafeDelivery?: true; managedOwnerMode?: true };
export const EMPTY_NATIVE_PUSH: NativePushState = { token: null, permission: 'default' };

export function parseNativePushState(value: unknown): NativePushState {
  if (!value || typeof value !== 'object') return EMPTY_NATIVE_PUSH;
  const input = value as { token?: unknown; permission?: unknown; permissionPrompt?: unknown; nativeCalls?: unknown; ownerAwarePush?: unknown; ownerSafeDelivery?: unknown; managedOwnerMode?: unknown };
  return {
    token: typeof input.token === 'string' && input.token.length >= 20 ? input.token : null,
    permission: input.permission === 'granted' || input.permission === 'denied' ? input.permission : 'default',
    ...(input.permissionPrompt === true ? { permissionPrompt: true as const } : {}),
    ...(input.nativeCalls === true ? { nativeCalls: true as const } : {}),
    ...(input.ownerAwarePush === true ? { ownerAwarePush: true as const } : {}),
    ...(input.ownerSafeDelivery === true ? { ownerSafeDelivery: true as const } : {}),
    ...(input.managedOwnerMode === true ? { managedOwnerMode: true as const } : {}),
  };
}

export function sameNativePushState(a: NativePushState, b: NativePushState): boolean {
  return a.token === b.token && a.permission === b.permission && a.permissionPrompt === b.permissionPrompt && a.nativeCalls === b.nativeCalls && a.ownerAwarePush === b.ownerAwarePush && a.ownerSafeDelivery === b.ownerSafeDelivery && a.managedOwnerMode === b.managedOwnerMode;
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
