import { registerDevice } from './pushApi';
import { apiDelete } from './apiClient';
import { parseNativePushState, getDevicePushDisabled } from './pushDeviceState';

type Bridge = { setPushOwnerFence?: (nonce: string, owner: string | null, requestId: string) => void; rotateFencedPushToken?: (nonce: string, requestId: string) => void };
type NativeWindow = Window & { VantaNativeSettings?: Bridge; __VANTA_NATIVE_SETTINGS__?: { nonce?: string }; __VANTA_NATIVE_PUSH_STATE__?: unknown };
const w = () => window as NativeWindow;
export const NATIVE_HANDOFF_PENDING = 'vanta_native_push_handoff_pending';
export const NATIVE_PUSH_OWNER = 'vanta_native_push_owner';
async function digest(token: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}
export function nativeHandoffSupported(): boolean {
  const native = w();
  return Boolean(native.__VANTA_NATIVE_SETTINGS__?.nonce && native.VantaNativeSettings?.setPushOwnerFence &&
    native.VantaNativeSettings?.rotateFencedPushToken && parseNativePushState(native.__VANTA_NATIVE_PUSH_STATE__).ownerAwarePush &&
    parseNativePushState(native.__VANTA_NATIVE_PUSH_STATE__).ownerSafeDelivery);
}
function bridgeAck(event: string, invoke: (nonce: string, requestId: string) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const nonce = w().__VANTA_NATIVE_SETTINGS__?.nonce;
    if (!nonce) { reject(new Error('Native settings unavailable')); return; }
    const requestId = crypto.randomUUID();
    const finish = (ok: boolean) => {
      clearTimeout(timer); window.removeEventListener(event, receive);
      ok ? resolve() : reject(new Error('Native handoff not confirmed'));
    };
    const receive = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.requestId === requestId) finish(detail.ok === true);
    };
    const timer = setTimeout(() => finish(false), 30000);
    window.addEventListener(event, receive);
    try { invoke(nonce, requestId); } catch { finish(false); }
  });
}
export function setNativePushFence(owner: string | null): Promise<void> {
  return bridgeAck('vanta-native-push-owner-result', (nonce, id) => {
    const bridge = w().VantaNativeSettings;
    if (!bridge?.setPushOwnerFence) throw new Error('Native fence unavailable');
    bridge.setPushOwnerFence(nonce, owner, id);
  });
}
export async function prepareNativePushHandoff(sourceToken: string): Promise<string> {
  if (!nativeHandoffSupported()) throw new Error('Updated Android app required');
  localStorage.setItem(NATIVE_HANDOFF_PENDING, '1');
  await setNativePushFence(null);
  const old = parseNativePushState(w().__VANTA_NATIVE_PUSH_STATE__).token;
  if (!old) throw new Error('Native token unavailable');
  // Unregister the old device before deleting the FCM token. The token is
  // never moved to another owner even if the old registration was absent.
  const result = await apiDelete<{ success?: boolean; removed?: boolean }>('/api/push/devices', sourceToken, { token: old });
  if (result?.success !== true) throw new Error('Push unregistration not confirmed');
  await bridgeAck('vanta-native-push-rotation-result', (nonce,id) => {
    const bridge = w().VantaNativeSettings;
    if (!bridge?.rotateFencedPushToken) throw new Error('Native rotation unavailable');
    bridge.rotateFencedPushToken(nonce,id);
  });
  const fresh = parseNativePushState(w().__VANTA_NATIVE_PUSH_STATE__).token;
  if (!fresh || fresh === old) throw new Error('Fresh native token not confirmed');
  localStorage.setItem(NATIVE_HANDOFF_PENDING, 'ready:' + await digest(fresh));
  return fresh;
}
export async function stageNativePushRegistration(targetId: string, targetToken: string, freshToken: string): Promise<boolean> {
  const state = parseNativePushState(w().__VANTA_NATIVE_PUSH_STATE__);
  if (!state.ownerAwarePush || !state.ownerSafeDelivery || state.token !== freshToken || localStorage.getItem(NATIVE_HANDOFF_PENDING) !== 'ready:' + await digest(freshToken)) throw new Error('Native token changed');
  if (state.permission === 'granted' && !getDevicePushDisabled(targetId)) {
    const device = await registerDevice(freshToken, { platform: 'android', provider: 'fcm', appVersion: 'android-owner-v1' }, targetToken);
    if (!device?.isActive) throw new Error('Target push registration unconfirmed');
    return true;
  }
  return false;
}
export async function cancelStagedNativePushRegistration(targetToken: string, freshToken: string): Promise<void> {
  // A failed profile verification never opens the local fence. Also remove the
  // staged registration, including an ambiguous network response if possible.
  const result = await apiDelete<{ success?: boolean }>('/api/push/devices', targetToken, { token: freshToken });
  if (result?.success !== true) throw new Error('Staged registration cleanup unconfirmed');
}
export async function completeNativePushRegistration(targetId: string, freshToken: string, registered: boolean): Promise<void> {
  const state = parseNativePushState(w().__VANTA_NATIVE_PUSH_STATE__);
  if (!state.ownerSafeDelivery || state.token !== freshToken ||
      localStorage.getItem(NATIVE_HANDOFF_PENDING) !== 'ready:' + await digest(freshToken)) throw new Error('Native registration changed');
  // Permission/opt-out can change during profile verification. Only open if
  // registration AND the current permission/preference are still confirmed.
  await setNativePushFence(registered && state.permission === 'granted' && !getDevicePushDisabled(targetId) ? targetId : null);
  localStorage.setItem(NATIVE_PUSH_OWNER, targetId);
  localStorage.removeItem(NATIVE_HANDOFF_PENDING);
}
export async function finishNativePushHandoff(targetId: string, targetToken: string, freshToken: string): Promise<void> {
  await completeNativePushRegistration(targetId, freshToken, await stageNativePushRegistration(targetId, targetToken, freshToken));
}
export async function resumeNativePushHandoff(targetId: string, targetToken: string): Promise<void> {
  const fresh = parseNativePushState(w().__VANTA_NATIVE_PUSH_STATE__).token;
  if (!fresh) throw new Error('Missing native token');
  // If the final registration already completed before a crash, require the same
  // recorded owner and re-confirm registration rather than reassigning a token.
  if (!localStorage.getItem(NATIVE_HANDOFF_PENDING) && localStorage.getItem(NATIVE_PUSH_OWNER) === targetId) {
    localStorage.setItem(NATIVE_HANDOFF_PENDING, 'ready:' + await digest(fresh));
  }
  await finishNativePushHandoff(targetId, targetToken, fresh);
}
