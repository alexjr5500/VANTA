import type { DeviceAccount } from './accountSwitching';
export const DEVICE_ACCOUNT_PREVIEW = process.env.NEXT_PUBLIC_DEVICE_ACCOUNT_PREVIEW === 'true';
export const OPEN_DEVICE_ACCOUNTS = 'vanta:open-device-accounts';
export function openDeviceAccounts() { window.dispatchEvent(new Event(OPEN_DEVICE_ACCOUNTS)); }
export function deviceAccountsEligible(user: { role?: string; status?: string; ageEligibility?: string } | null) {
  return DEVICE_ACCOUNT_PREVIEW && user?.status === 'ACTIVE' && user.ageEligibility === 'adult' &&
    ['USER', 'CREATOR'].includes(user.role ?? '');
}
export type DeviceRoster = { activeId: string; accounts: DeviceAccount[]; switchableIds?: string[] };
export type SwitchPair = { userId: string; token: string; refreshToken: string; expiresIn: number };
export const DEVICE_ACCOUNT_SWITCH_PILOT = DEVICE_ACCOUNT_PREVIEW && process.env.NEXT_PUBLIC_DEVICE_ACCOUNT_SWITCH_ENABLED === 'true';
export const DEVICE_ACCOUNT_ANDROID_PILOT = DEVICE_ACCOUNT_SWITCH_PILOT && process.env.NEXT_PUBLIC_DEVICE_ACCOUNT_ANDROID_ENABLED === 'true';
export class DeviceAccountApiError extends Error {
  constructor(public readonly status: number, public readonly code?: string) { super('Account operation unavailable. Please retry.'); }
}
async function request<T>(operation: string, token: string, data?: object): Promise<T> {
  const response = await fetch('/api/device-accounts' + (operation ? '/' + operation : ''), {
    method: data ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    headers: { authorization: 'Bearer ' + token, 'x-vanta-device-request': '1', 'content-type': 'application/json' },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new DeviceAccountApiError(response.status, result.code);
  return result as T;
}
export async function loadDeviceRoster(token: string): Promise<DeviceRoster> {
  try { return await request<DeviceRoster>('', token); }
  catch (error) {
    if (!(error instanceof DeviceAccountApiError) || error.code !== 'NOT_INITIALIZED') throw error;
    await request('initialize', token, {});
    return request<DeviceRoster>('', token);
  }
}
export const reconnectDeviceRoster = (token: string) => request('reconnect', token, {});
export const enrollDeviceAccount = (token: string, candidateToken: string) => request('enroll', token, { candidateToken });
export const removeDeviceAccount = (token: string, userId: string) => request('remove', token, { userId });
export const getExistingDeviceRoster = (token: string) => request<DeviceRoster>('', token);
export const closeLastDeviceAccount = (token: string) => request<{ closed: boolean }>('close-last', token, {});
export const switchDeviceAccount = (token: string, userId: string, nonce: string, logoutSource = false) => request<SwitchPair>('switch', token, { userId, nonce, ...(logoutSource ? { logoutSource: true } : {}) });
export const recoverDeviceAccount = (token: string, userId: string, nonce: string, logoutSource = false) => request<SwitchPair>('recover', token, { userId, nonce, ...(logoutSource ? { logoutSource: true } : {}) });
