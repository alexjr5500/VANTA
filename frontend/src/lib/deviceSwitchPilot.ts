import { DEVICE_ACCOUNT_ANDROID_PILOT, recoverDeviceAccount, switchDeviceAccount, type SwitchPair } from './deviceAccountApi';
import { consistentSession, sessionIdentity } from './sessionSnapshot';
import { authGetMe, type AuthUser } from './authApi';
import { accountSwitchDestination } from './accountSwitchDestination';

export const PENDING_DEVICE_SWITCH = 'vanta_device_switch_pending';
const TOKEN = 'vanta_token', REFRESH = 'vanta_refresh_token', USER = 'vanta_user';
const LOCK = 'vanta-auth-token-refresh';
type Pending = { sourceId: string; targetId: string; nonce: string; logoutSource?: boolean };
export function parsePendingSwitch(raw: string | null): Pending | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw);
    return typeof p.sourceId === 'string' && typeof p.targetId === 'string' && p.sourceId !== p.targetId && (p.logoutSource === undefined || typeof p.logoutSource === 'boolean') &&
      /^[a-f0-9]{64}$/.test(p.nonce) ? { sourceId: p.sourceId, targetId: p.targetId, nonce: p.nonce, ...(p.logoutSource ? { logoutSource: true } : {}) } : null;
  } catch { return null; }
}
export function canPilotSwitch(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.locks && (!isAndroid() || DEVICE_ACCOUNT_ANDROID_PILOT);
}
function isAndroid() { return /\bVANTAAndroid\b/.test(navigator.userAgent); }
export async function pilotPlatformReady(): Promise<boolean> {
  if (!canPilotSwitch()) return false;
  if (isAndroid()) {
    const native = await import('./nativePushHandoff');
    return native.nativeHandoffSupported() && !localStorage.getItem(native.NATIVE_HANDOFF_PENDING);
  }
  return true;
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
function validatePair(pair: SwitchPair, target: string): void {
  if (pair.userId !== target || !pair.refreshToken || !consistentSession(pair.token, pair.refreshToken, { id: target })) throw new Error('Target mismatch');
}
async function verifyPair(pair: SwitchPair, target: string): Promise<AuthUser> {
  validatePair(pair, target);
  const response = await authGetMe(pair.token);
  const owner: AuthUser | undefined = response.user;
  if (!owner || owner.id !== target || owner.status !== 'ACTIVE' || owner.ageEligibility !== 'adult' ||
      !consistentSession(pair.token, pair.refreshToken, owner)) throw new Error('Target verification failed');
  return owner;
}
function persistPair(pair: SwitchPair, owner: AuthUser): void {
  localStorage.setItem(TOKEN, pair.token);
  localStorage.setItem(REFRESH, pair.refreshToken);
  localStorage.setItem(USER, JSON.stringify(owner));
  for (const key of ['sparklive_token', 'sparklive_refresh_token', 'sparklive_user']) localStorage.removeItem(key);
}
async function commitPair(pair: SwitchPair, target: string): Promise<void> {
  persistPair(pair, await verifyPair(pair, target));
}
export async function beginPilotSwitch(sourceId: string, targetId: string, fence: () => void, logoutSource = false): Promise<void> {
  if (!sourceId || !targetId || sourceId === targetId || !await pilotPlatformReady()) throw new Error('Pilot platform or account unavailable');
  await navigator.locks.request(LOCK, async () => {
    if (localStorage.getItem(PENDING_DEVICE_SWITCH)) throw new Error('Switch already pending');
    const token = localStorage.getItem(TOKEN);
    if (!token || sessionIdentity(token,'access')?.userId !== sourceId || !await pilotPlatformReady()) throw new Error('Account changed');
    const destination = accountSwitchDestination(window.location.pathname);
    const pending = { sourceId, targetId, nonce: nonce(), ...(logoutSource ? { logoutSource: true } : {}) };
    // Persist only transition metadata, never a second copy of credentials.
    localStorage.setItem(PENDING_DEVICE_SWITCH, JSON.stringify(pending));
    fence();
    const native = isAndroid() ? await import('./nativePushHandoff') : null;
    const web = !native ? await import('./webPushHandoff') : null;
    let verified = false;
    try {
      const fresh = native ? await native.prepareNativePushHandoff(token) : null;
      if (web) await web.prepareWebPushHandoff(token);
      let pair: SwitchPair;
      try { pair = await switchDeviceAccount(token, targetId, pending.nonce, logoutSource); }
      catch { pair = await recoverDeviceAccount(token, targetId, pending.nonce, logoutSource); }
      validatePair(pair, targetId);
      if (native && fresh) {
        // Registration and /me are independent authenticated network requests.
        // The display fence remains closed until BOTH have succeeded. Wait
        // for both to settle, even on failure, before clearing/reloading.
        const [profile, registration] = await Promise.allSettled([
          verifyPair(pair, targetId),
          native.stageNativePushRegistration(targetId, pair.token, fresh),
        ]);
        if (profile.status !== 'fulfilled' || registration.status !== 'fulfilled') {
          await native.cancelStagedNativePushRegistration(pair.token, fresh).catch(() => {});
          throw new Error('Target handoff unconfirmed');
        }
        try {
          persistPair(pair, profile.value);
          await native.completeNativePushRegistration(targetId, fresh, registration.value);
        } catch (error) {
          await native.setNativePushFence(null).catch(() => {});
          await native.cancelStagedNativePushRegistration(pair.token, fresh).catch(() => {});
          throw error;
        }
      } else {
        await commitPair(pair, targetId);
        if (web) await web.finishWebPushHandoff(targetId);
      }
      verified = true;
    } catch {
      if (web) await web.setWebPushFence(null).catch(() => {});
      if (native) await native.setNativePushFence(null).catch(() => {});
      // Ambiguous/expired recovery is fail closed. Never guess the active owner.
      clearLocalSession();
    }
    localStorage.removeItem(PENDING_DEVICE_SWITCH);
    // A full document replacement destroys stale async callbacks as well as
    // component/cache state. Never carry source-account query strings or IDs.
    window.location.replace(verified ? destination : '/login');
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
    const native = isAndroid() ? await import('./nativePushHandoff') : null;
    const web = !native ? await import('./webPushHandoff') : null;
    try {
      if (native) await native.setNativePushFence(null);
      if (web) await web.setWebPushFence(null);
      if (!pending || !token) throw new Error('Invalid recovery');
      const owner = sessionIdentity(token,'access')?.userId;
      if (owner === pending.targetId) {
        const refresh = localStorage.getItem(REFRESH);
        if (!refresh) throw new Error('Incomplete target credentials');
        await commitPair({ userId: pending.targetId, token, refreshToken: refresh, expiresIn: 0 }, pending.targetId);
      } else {
        if (owner !== pending.sourceId) throw new Error('Invalid recovery');
        await commitPair(await recoverDeviceAccount(token, pending.targetId, pending.nonce, pending.logoutSource === true), pending.targetId);
      }
      if (native) {
        // Resume only if the completed rotation is proven by the persisted digest.
        const active = localStorage.getItem(TOKEN);
        if (!active) throw new Error('Missing recovered credentials');
        await native.resumeNativePushHandoff(pending.targetId, active);
      }
      if (web) await web.finishWebPushHandoff(pending.targetId);
    } catch {
      if (web) await web.setWebPushFence(null).catch(() => {});
      if (native) await native.setNativePushFence(null).catch(() => {});
      clearLocalSession();
    }
    localStorage.removeItem(PENDING_DEVICE_SWITCH);
    return true;
  });
}
