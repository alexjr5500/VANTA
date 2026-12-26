'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useAuth } from '@/context/AuthContext';
import { DEVICE_ACCOUNT_SWITCH_PILOT } from '@/lib/deviceAccountApi';
import { PENDING_DEVICE_SWITCH, noExistingBrowserPush } from '@/lib/deviceSwitchPilot';
import { WEB_PUSH_MANAGED, WEB_PUSH_OWNER, setWebPushFence } from '@/lib/webPushHandoff';
import { sessionIdentity } from '@/lib/sessionSnapshot';
import { NATIVE_HANDOFF_PENDING, NATIVE_PUSH_OWNER, setNativePushFence } from '@/lib/nativePushHandoff';
import { getPermissionState, isPushSupported, registerServiceWorker, subscribeAndRegister, unsubscribeAndUnregister, type PushPermissionState } from '@/lib/pushClient';
import { fetchPushConfig, registerDevice, unregisterDeviceByToken } from '@/lib/pushApi';
import { EMPTY_NATIVE_PUSH, parseNativePushState, sameNativePushState, getDevicePushDisabled, setDevicePushDisabled, type NativePushState } from '@/lib/pushDeviceState';

export type PushStatus = 'unsupported' | 'unconfigured' | 'permission-pending' | 'permission-denied' | 'granted' | 'enabled' | 'disabled' | 'network-error' | 'error';
type Result = { ok: boolean; reason?: string };
type NativeWindow = Window & {
  __VANTA_NATIVE_PUSH_STATE__?: NativePushState;
  __VANTA_NATIVE_FCM_TOKEN__?: string;
  __VANTA_NATIVE_SETTINGS__?: { nonce?: string };
  VantaNativeSettings?: { openNotificationSettings?: (nonce: string) => void; requestNotificationPermission?: (nonce: string) => boolean };
};

interface PushContextValue {
  supported: boolean;
  nativePermissionPromptAvailable: boolean;
  status: PushStatus;
  permission: PushPermissionState;
  deviceId: string | null;
  configIssue: string | null;
  busy: boolean;
  refresh: () => Promise<Result>;
  enablePush: () => Promise<Result>;
  disablePush: () => Promise<Result>;
}
const PushContext = createContext<PushContextValue | undefined>(undefined);

export function PushProvider({ children }: { children: ReactNode }) {
  const { token, user } = useAuth();
  const userId = user?.id;
  const [supported, setSupported] = useState(false);
  const [status, setStatus] = useState<PushStatus>('unsupported');
  const [permission, setPermission] = useState<PushPermissionState>('default');
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [configIssue, setConfigIssue] = useState<string | null>(null);
  const [native, setNative] = useState<NativePushState>(EMPTY_NATIVE_PUSH);
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const pendingPassive = useRef(false);
  const latestSync = useRef<() => Promise<Result>>(async () => ({ ok: false }));
  const latest = useRef({ token, userId, native });
  latest.current = { token, userId, native };
  const registered = useRef<{ userId: string; token: string; id: string } | null>(null);

  const syncInternal = useCallback(async (intent: 'passive' | 'enable' | 'disable' | 'refresh'): Promise<Result> => {
    if (!token || !userId || user?.status === 'SUSPENDED') return { ok: false, reason: 'no-session' };
    if (DEVICE_ACCOUNT_SWITCH_PILOT && localStorage.getItem(PENDING_DEVICE_SWITCH)) return { ok: false, reason: 'switch-pending' };
    if (DEVICE_ACCOUNT_SWITCH_PILOT && sessionIdentity(localStorage.getItem('vanta_token'), 'access')?.userId !== userId) return { ok: false, reason: 'state-changed' };
    if (operation.current) {
      if (intent === 'passive') pendingPassive.current = true;
      return { ok: false, reason: 'in-flight' };
    }
    operation.current = true;
    setBusy(true);
    const current = () => latest.current.userId === userId && Boolean(latest.current.token) &&
      (!DEVICE_ACCOUNT_SWITCH_PILOT || (!localStorage.getItem(PENDING_DEVICE_SWITCH) && sessionIdentity(localStorage.getItem('vanta_token'), 'access')?.userId === userId));
    const publish = (next: PushStatus, id: string | null = null) => {
      if (current()) { setStatus(next); setDeviceId(id); }
    };
    const android = /\bVANTAAndroid\b/.test(navigator.userAgent);
    try {
      const ownerMode = android && Boolean(native.managedOwnerMode || localStorage.getItem(NATIVE_PUSH_OWNER) || localStorage.getItem(NATIVE_HANDOFF_PENDING));
      const webManaged = !android && localStorage.getItem(WEB_PUSH_MANAGED) === '1';
      if (webManaged && localStorage.getItem(WEB_PUSH_OWNER) !== userId) {
        await setWebPushFence(null);
        // A new normal login may enable push only with no old local subscription.
        if (intent !== 'enable' || !await noExistingBrowserPush()) {
          publish('disabled'); return {ok:false, reason:'notification-owner-changed'};
        }
        localStorage.setItem(WEB_PUSH_OWNER, userId);
      }
      // Until the first successful handoff, suppress native passive registration
      // in the isolated pilot. Never downgrade a recipient-aware registration.
      if (ownerMode && (!native.ownerSafeDelivery || localStorage.getItem(NATIVE_HANDOFF_PENDING) || localStorage.getItem(NATIVE_PUSH_OWNER) !== userId)) {
        await setNativePushFence(null).catch(() => {});
        publish('disabled'); return { ok: false, reason: 'native-handoff-required' };
      }
      setSupported(android || isPushSupported());
      if (intent === 'enable' || intent === 'disable') {
        if (!setDevicePushDisabled(userId, intent === 'disable')) {
          publish('error');
          return { ok: false, reason: 'preference-storage-failed' };
        }
      }

      if (intent === 'disable' || getDevicePushDisabled(userId)) {
        // The off preference is written first, so focus/reload cannot silently
        // re-register a device while its unregister request is being retried.
        let ok = true;
        if (android) {
          if (ownerMode) await setNativePushFence(null);
          const tokens = new Set([native.token, registered.current?.userId === userId ? registered.current.token : null].filter((value): value is string => Boolean(value)));
          for (const value of tokens) if (!await unregisterDeviceByToken(value, token)) ok = false;
          if (ok && registered.current?.userId === userId) registered.current = null;
        } else {
          if (webManaged) await setWebPushFence(null);
          ok = await unsubscribeAndUnregister(token);
        }
        publish(ok ? 'disabled' : 'network-error');
        return { ok, ...(ok ? {} : { reason: 'unregister-failed' }) };
      }

      if (android) {
        setPermission(native.permission);
        if (native.permission !== 'granted') {
          if (native.permission === 'denied') {
            if (ownerMode) await setNativePushFence(null);
            const tokens = new Set([native.token, registered.current?.userId === userId ? registered.current.token : null].filter((value): value is string => Boolean(value)));
            let ok = true;
            for (const value of tokens) if (!await unregisterDeviceByToken(value, token)) ok = false;
            if (registered.current?.userId === userId) registered.current = null;
            if (!ok) { publish('network-error'); return { ok: false, reason: 'unregister-failed' }; }
          }
          publish(native.permission === 'denied' ? 'permission-denied' : 'permission-pending');
          if (intent === 'enable') {
            const w = window as NativeWindow;
            const nonce = w.__VANTA_NATIVE_SETTINGS__?.nonce;
            if (native.permission === 'denied') {
              if (nonce) w.VantaNativeSettings?.openNotificationSettings?.(nonce);
            } else if (native.permissionPrompt && nonce && current()) {
              // Android grants/denies asynchronously. The bridge publishes the
              // authoritative state and the existing passive flow registers FCM
              // only after permission is actually granted.
              const requested = w.VantaNativeSettings?.requestNotificationPermission?.(nonce);
              if (requested) return { ok: false, reason: 'native-permission-requested' };
            }
          }
          return { ok: false, reason: native.permission === 'denied' ? 'permission-denied' : 'native-state-pending' };
        }
        if (!native.token) { publish('permission-pending'); return { ok: false, reason: 'native-token-pending' }; }
        const previous = registered.current;
        if (previous?.userId === userId && previous.token !== native.token) {
          if (!await unregisterDeviceByToken(previous.token, token)) {
            publish('network-error'); return { ok: false, reason: 'unregister-failed' };
          }
          registered.current = null;
        }
        const config = await fetchPushConfig();
        if (!config) { publish('network-error'); return { ok: false, reason: 'network-error' }; }
        if (!config.providers?.fcm) { publish('unconfigured'); return { ok: false, reason: 'not-configured' }; }
        if (!current() || latest.current.native.token !== native.token || latest.current.native.permission !== 'granted') {
          pendingPassive.current = true;
          return { ok: false, reason: 'state-changed' };
        }
        const device = await registerDevice(native.token, { platform: 'android', provider: 'fcm', deviceModel: navigator.userAgent.slice(0, 120), appVersion: ownerMode ? 'android-owner-v1' : native.nativeCalls ? 'android-call-v1' : 'android' }, token);
        if (!current()) {
          if (device?.isActive) await unregisterDeviceByToken(native.token, token);
          return { ok: false, reason: 'state-changed' };
        }
        if (!device?.isActive) { publish('network-error'); return { ok: false, reason: 'registration-failed' }; }
        registered.current = { userId, token: native.token, id: device.id };
        if (latest.current.native.token !== native.token || latest.current.native.permission !== 'granted') {
          pendingPassive.current = true;
          return { ok: false, reason: 'state-changed' };
        }
        if (ownerMode) {
          if (!current() || localStorage.getItem(NATIVE_HANDOFF_PENDING) || !native.ownerAwarePush) return { ok: false, reason: 'state-changed' };
          await setNativePushFence(userId);
          if (!current()) { await setNativePushFence(null).catch(() => {}); return { ok: false, reason: 'state-changed' }; }
        }
        publish('enabled', device.id);
        return { ok: true };
      }

      if (!isPushSupported()) { publish('unsupported'); return { ok: false, reason: 'unsupported' }; }
      const config = await fetchPushConfig();
      if (!config) { setConfigIssue(null); publish('network-error'); return { ok: false, reason: 'network-error' }; }
      if (!config.vapidPublicKey) {
        setConfigIssue(config.webpushConfigIssue || 'Push is not yet configured on the server.');
        publish('unconfigured'); return { ok: false, reason: 'not-configured' };
      }
      setConfigIssue(null);
      await registerServiceWorker();
      const currentPermission = await getPermissionState().catch(() => 'default' as PushPermissionState);
      setPermission(currentPermission);
      if (currentPermission === 'denied' || (currentPermission === 'default' && intent !== 'enable')) {
        publish(currentPermission === 'denied' ? 'permission-denied' : 'permission-pending');
        return { ok: false, reason: currentPermission === 'denied' ? 'permission-denied' : 'permission-pending' };
      }
      if (webManaged) await setWebPushFence(null);
      const result = await subscribeAndRegister(token, { requestPermission: intent === 'enable' });
      if (!current()) {
        if (result.ok) await unsubscribeAndUnregister(token);
        return { ok: false, reason: 'state-changed' };
      }
      setPermission(result.permission || currentPermission);
      if (result.ok && result.permission === 'granted' && result.deviceId) {
        if (webManaged) {
          if (!current()) return {ok:false,reason:'state-changed'};
          await setWebPushFence(userId);
        }
        publish('enabled', result.deviceId);
        return { ok: true };
      }
      publish(result.reason === 'permission-denied' ? 'permission-denied' : result.reason === 'permission-pending' ? 'permission-pending' : 'network-error');
      return { ok: false, reason: result.reason };
    } catch {
      publish('network-error');
      return { ok: false, reason: 'network-error' };
    } finally {
      operation.current = false;
      setBusy(false);
      if (pendingPassive.current) {
        pendingPassive.current = false;
        queueMicrotask(() => { void latestSync.current(); });
      }
    }
  }, [token, userId, native, user?.status]);

  const sync = useCallback(async (intent: 'passive' | 'enable' | 'disable' | 'refresh'): Promise<Result> => {
    if (DEVICE_ACCOUNT_SWITCH_PILOT && navigator.locks) {
      return navigator.locks.request('vanta-auth-token-refresh', () => syncInternal(intent));
    }
    return syncInternal(intent);
  }, [syncInternal]);
  const passive = useCallback(() => sync('passive'), [sync]);
  latestSync.current = passive;
  useEffect(() => {
    if (!/\bVANTAAndroid\b/.test(navigator.userAgent)) return;
    const accept = (value: unknown) => {
      const next = parseNativePushState(value);
      setNative(previous => sameNativePushState(previous, next) ? previous : next);
    };
    const w = window as NativeWindow;
    accept(w.__VANTA_NATIVE_PUSH_STATE__ || { token: w.__VANTA_NATIVE_FCM_TOKEN__ });
    const receive = (event: Event) => accept((event as CustomEvent).detail);
    window.addEventListener('vanta-native-fcm-token', receive);
    return () => window.removeEventListener('vanta-native-fcm-token', receive);
  }, []);

  useEffect(() => {
    if (!token || !userId) {
      registered.current = null;
      setDeviceId(null); setStatus('unsupported'); setPermission('default');
      return;
    }
    void passive();
  }, [token, userId, passive]);

  useEffect(() => {
    const onFocus = () => { void passive(); };
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'vanta-push-subscription-changed') void passive();
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('message', onSwMessage);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('message', onSwMessage);
    };
  }, [passive]);

  const value: PushContextValue = {
    supported, nativePermissionPromptAvailable: native.permissionPrompt === true, status, permission, deviceId, configIssue, busy,
    refresh: () => sync('refresh'),
    enablePush: () => sync('enable'),
    disablePush: () => sync('disable'),
  };
  return <PushContext.Provider value={value}>{children}</PushContext.Provider>;
}
export function usePush(): PushContextValue {
  const context = useContext(PushContext);
  if (!context) throw new Error('usePush must be used within PushProvider');
  return context;
}
