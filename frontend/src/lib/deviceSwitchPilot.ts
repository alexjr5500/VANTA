import { recoverDeviceAccount, switchDeviceAccount, type SwitchPair } from './deviceAccountApi';
import { consistentSession, sessionIdentity } from './sessionSnapshot';
import { authGetMe, type AuthUser } from './authApi';

export const PENDING_DEVICE_SWITCH = 'vanta_device_switch_pending';
const TOKEN = 'vanta_token', REFRESH = 'vanta_refresh_token', USER = 'vanta_user';
const LOCK = 'vanta-auth-token-refresh';
type Pending = { sourceId: string; targetId: string; nonce: string };
export function parsePendingSwitch(raw: string | null): Pending | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw);
    return typeof p.sourceId === 'string' && typeof p.targetId === 'string' && p.sourceId !== p.targetId &&
      /^[a-f0-9]{64}$/.test(p.nonce) ? { sourceId: p.sourceId, targetId: p.targetId, nonce: p.nonce } : null;
  } catch { return null; }
}
export function canPilotSwitch(): boolean {
  // Android is not offered activation until native handoff is tested on device.
  return typeof navigator !== 'undefined' && !!navigator.locks && !/\bVANTAAndroid\b/.test(navigator.userAgent);
}
export async function noExistingBrowserPush(): Promise<boolean> {
  // The initial pilot deliberately excludes existing push subscriptions,
  // including stale local registration records. No silent token re-parenting.
  try {
    if (localStorage.getItem('vanta_push_subscription_token') || localStorage.getItem('vanta_push_device_id')) return false;
    if (!('serviceWorker' in navigator)) return true;
    const registrations = await navigator.serviceWorker.getRegistrations();
    for (const registration of registrations) if (await registration.pushManager?.getSubscription()) return false;
    return true;
  } catch { return false; }
}
function nonce() { return Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2,'0')).join(''); }
function clearLocalSession() {
  for (const key of [TOKEN, REFRESH, USER, 'sparklive_token', 'sparklive_refresh_token', 'sparklive_user']) localStorage.removeItem(key);
}
async function commitPair(pair: SwitchPair, target: string): Promise<void> {
  if (pair.userId !== target || !pair.refreshToken || !consistentSession(pair.token, pair.refreshToken, { id: target })) throw new Error('Target mismatch');
  const response = await authGetMe(pair.token);
  const owner: AuthUser | undefined = response.user;
  if (!owner || owner.id !== target || owner.status !== 'ACTIVE' || owner.ageEligibility !== 'adult' ||
      !consistentSession(pair.token, pair.refreshToken, owner)) throw new Error('Target verification failed');
  localStorage.setItem(TOKEN, pair.token);
  localStorage.setItem(REFRESH, pair.refreshToken);
  localStorage.setItem(USER, JSON.stringify(owner));
  for (const key of ['sparklive_token', 'sparklive_refresh_token', 'sparklive_user']) localStorage.removeItem(key);
}
export async function beginPilotSwitch(sourceId: string, targetId: string, fence: () => void): Promise<void> {
  if (!sourceId || !targetId || sourceId === targetId || !canPilotSwitch() || !await noExistingBrowserPush()) throw new Error('This pilot requires distinct accounts and a browser without push registration');
  await navigator.locks.request(LOCK, async () => {
    if (localStorage.getItem(PENDING_DEVICE_SWITCH)) throw new Error('Switch already pending');
    const token = localStorage.getItem(TOKEN);
    if (!token || sessionIdentity(token,'access')?.userId !== sourceId || !await noExistingBrowserPush()) throw new Error('Account changed');
    const pending = { sourceId, targetId, nonce: nonce() };
    // Persist only transition metadata, never a second copy of credentials.
    localStorage.setItem(PENDING_DEVICE_SWITCH, JSON.stringify(pending));
    fence();
    try {
      let pair: SwitchPair;
      try { pair = await switchDeviceAccount(token, targetId, pending.nonce); }
      catch { pair = await recoverDeviceAccount(token, targetId, pending.nonce); }
      await commitPair(pair, targetId);
    } catch {
      // Ambiguous/expired recovery is fail closed. Never guess the active owner.
      clearLocalSession();
    }
    localStorage.removeItem(PENDING_DEVICE_SWITCH);
    window.location.replace('/reels');
  });
}
export async function recoverPendingPilotSwitch(): Promise<boolean> {
  if (!localStorage.getItem(PENDING_DEVICE_SWITCH)) return false;
  if (!canPilotSwitch()) {
    clearLocalSession(); localStorage.removeItem(PENDING_DEVICE_SWITCH); return true;
  }
  return navigator.locks.request(LOCK, async () => {
    const raw = localStorage.getItem(PENDING_DEVICE_SWITCH);
    if (!raw) return false; // Another tab finished while we waited.
    const pending = parsePendingSwitch(raw);
    const token = localStorage.getItem(TOKEN);
    try {
      if (!pending || !token) throw new Error('Invalid recovery');
      const owner = sessionIdentity(token,'access')?.userId;
      if (owner === pending.targetId) {
        const refresh = localStorage.getItem(REFRESH);
        if (!refresh) throw new Error('Incomplete target credentials');
        await commitPair({ userId: pending.targetId, token, refreshToken: refresh, expiresIn: 0 }, pending.targetId);
      } else {
        if (owner !== pending.sourceId) throw new Error('Invalid recovery');
        await commitPair(await recoverDeviceAccount(token, pending.targetId, pending.nonce), pending.targetId);
      }
    } catch { clearLocalSession(); }
    localStorage.removeItem(PENDING_DEVICE_SWITCH);
    return true;
  });
}
