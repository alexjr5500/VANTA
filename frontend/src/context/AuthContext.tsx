"use client";
import { sharedContentDestination } from '@/lib/sharedContentDestination';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { storage } from '@/lib/platformStorage';
import { DEVICE_ACCOUNT_PREVIEW, DEVICE_ACCOUNT_SWITCH_PILOT, deviceAccountsEligible, getExistingDeviceRoster, closeLastDeviceAccount, DeviceAccountApiError } from '@/lib/deviceAccountApi';
import { beginPilotSwitch, recoverPendingPilotSwitch, PENDING_DEVICE_SWITCH, pilotPlatformReady } from '@/lib/deviceSwitchPilot';
import { LoaderCircle } from 'lucide-react';
import { ProfileSkeleton } from '@/components/profile/v2/ProfileSkeleton';
import { consistentSession, sameSessionIdentity } from '@/lib/sessionSnapshot';
import { clearOfflineHome } from '@/lib/offlineHome';
import { authGetMe, authRefreshToken, authLogout } from '@/lib/authApi';
import type { AuthUser } from '@/lib/authApi';
import { ApiError } from '@/lib/api';
import { apiGet, invalidateCache, cancelAllRequests } from '@/lib/apiClient';
import { disconnectAllSockets } from '@/lib/socketClient';
import { unregisterDeviceByToken } from '@/lib/pushApi';
import { unsubscribeAndUnregister } from '@/lib/pushClient';
import { emitProfileMediaUpdate, versionMediaUrl } from '@/lib/profileMedia';

interface AuthContextType {
  user: AuthUser | null;
  token: string | null;
  refreshToken: string | null;
  login: (userData: AuthUser, accessToken: string, refreshToken?: string) => void;
  updateUser: (userData: Partial<AuthUser>, options?: { versionMedia?: boolean }) => Promise<AuthUser | null>;
  logout: () => void;
  isLoading: boolean;
  error: string | null;
  setError: (error: string | null) => void;
  isRefreshing: boolean;
  /** Latest provider-owned access token for background media transfers. */
  getAccessToken: () => string | null;
  /** Refresh using the existing single-flight auth recovery; no new auth store. */
  renewAccessToken: () => Promise<string | null>;
  revalidateAccount: () => Promise<AuthUser | null>;
  switchPilotAccount: (targetId: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const TOKEN_STORAGE_KEY = 'vanta_token';
const REFRESH_TOKEN_STORAGE_KEY = 'vanta_refresh_token';
const USER_STORAGE_KEY = 'vanta_user';
// Legacy pre-VANTA auth keys: read/migrated once and removed so existing
// sessions carry over seamlessly to the vanta_* storage keys.
const LEGACY_STORAGE_KEYS = ['sparklive_token', 'sparklive_refresh_token', 'sparklive_user'] as const;
const USER_SYNC_CHANNEL = 'vanta-user-sync';
const REFRESH_TOKEN_INTERVAL = 5 * 60 * 1000; // Refresh every 5 minutes

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [crossTabReloading, setCrossTabReloading] = useState(false);
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const signOutPending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const userRef = useRef<AuthUser | null>(null);
  const tokenRef = useRef<string | null>(null);
  const refreshTokenRef = useRef<string | null>(null);
  const refreshInFlightRef = useRef<Promise<string | null> | null>(null);
  const sessionGeneration = useRef(0);
  const loggingOut = useRef(false);
  const needsRefresh = useRef(false);
  
  const router = useRouter();
  const pathname = usePathname();

  const updateUser = useCallback(async (
    userData: Partial<AuthUser>,
    options: { versionMedia?: boolean } = {},
  ) => {
    const currentUser = userRef.current || user;
    if (!currentUser) return null;
    const version = Date.now();
    const nestedAvatar = userData.profile?.avatarUrl;
    const incomingAvatar = userData.avatarUrl !== undefined ? userData.avatarUrl : userData.avatar !== undefined ? userData.avatar : typeof nestedAvatar === 'string' || nestedAvatar === null ? nestedAvatar : undefined;
    const incomingBanner = userData.bannerUrl;
    const avatar = options.versionMedia && incomingAvatar !== undefined
      ? versionMediaUrl(incomingAvatar, version)
      : incomingAvatar;
    const bannerUrl = options.versionMedia && incomingBanner !== undefined
      ? versionMediaUrl(incomingBanner, version)
      : incomingBanner;
    const nextUser: AuthUser = {
      ...currentUser,
      ...userData,
      ...(incomingAvatar !== undefined ? { avatar, avatarUrl: avatar, profile: { ...currentUser.profile, ...userData.profile, avatarUrl: avatar, avatar } } : {}),
      ...(incomingBanner !== undefined ? { bannerUrl } : {}),
    };
    const mediaUpdate = {
      userId: currentUser.id,
      avatar,
      bannerUrl,
      previousAvatar: currentUser.avatar ?? currentUser.avatarUrl,
      previousBannerUrl: currentUser.bannerUrl,
      updatedAt: version,
    };
    setUser(nextUser);
    userRef.current = nextUser;
    emitProfileMediaUpdate(mediaUpdate);
    await storage.setItem(USER_STORAGE_KEY, JSON.stringify(nextUser));
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel(USER_SYNC_CHANNEL);
      channel.postMessage({ user: nextUser, mediaUpdate });
      channel.close();
    }
    invalidateCache();
    return nextUser;
  }, [user]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  useEffect(() => {
    refreshTokenRef.current = refreshToken;
  }, [refreshToken]);

  // localStorage is shared by tabs. Keep rotated credentials synchronized so
  // one tab cannot continue using (and later reject) another tab's old token.
  useEffect(() => {
    const syncStoredSession = (event: StorageEvent) => {
      if (DEVICE_ACCOUNT_PREVIEW) {
        if (event.storageArea !== localStorage || (event.key !== null && ![TOKEN_STORAGE_KEY, REFRESH_TOKEN_STORAGE_KEY, USER_STORAGE_KEY, PENDING_DEVICE_SWITCH].includes(event.key))) return;
        if (localStorage.getItem(PENDING_DEVICE_SWITCH)) {
          clearOfflineHome(); sessionGeneration.current++; loggingOut.current = true;
          cancelAllRequests(); disconnectAllSockets(); invalidateCache();
          setCrossTabReloading(true); window.location.reload(); return;
        }
        let nextToken: string | null = null;
        let nextRefresh: string | null = null;
        let nextUser: AuthUser | null = null;
        try {
          nextToken = localStorage.getItem(TOKEN_STORAGE_KEY);
          nextRefresh = localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY);
          const raw = localStorage.getItem(USER_STORAGE_KEY);
          nextUser = raw ? JSON.parse(raw) : null;
        } catch { /* fail closed below */ }
        if (consistentSession(nextToken, nextRefresh, nextUser) && sameSessionIdentity(tokenRef.current, nextToken) && nextUser?.id === userRef.current?.id) {
          // Same-session token rotation only. Never combine individual events.
          tokenRef.current = nextToken; refreshTokenRef.current = nextRefresh; userRef.current = nextUser;
          setToken(nextToken); setRefreshToken(nextRefresh); setUser(nextUser);
          return;
        }
        // A different session or incoherent write must never render the old
        // application tree with new credentials. Stop all old work and reload.
        clearOfflineHome(); sessionGeneration.current++; loggingOut.current = true;
        cancelAllRequests(); disconnectAllSockets(); invalidateCache();
        setCrossTabReloading(true);
        window.location.reload();
        return;
      }
      if (event.key === TOKEN_STORAGE_KEY) {
        if (!sameSessionIdentity(tokenRef.current, event.newValue)) clearOfflineHome();
        setToken(event.newValue);
        tokenRef.current = event.newValue;
      } else if (event.key === REFRESH_TOKEN_STORAGE_KEY) {
        setRefreshToken(event.newValue);
        refreshTokenRef.current = event.newValue;
      } else if (event.key === USER_STORAGE_KEY) {
        if (!event.newValue) {
          setUser(null);
          userRef.current = null;
          return;
        }
        try {
          const nextUser = JSON.parse(event.newValue) as AuthUser;
          setUser(nextUser);
          userRef.current = nextUser;
        } catch {
          // Ignore malformed cached profile data; /me remains authoritative.
        }
      }
    };
    window.addEventListener('storage', syncStoredSession);
    return () => window.removeEventListener('storage', syncStoredSession);
  }, []);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(USER_SYNC_CHANNEL);
    channel.onmessage = ({ data }) => {
      // Profile broadcasts are updates to the same authenticated owner, not a login.
      if (!data?.user || data.user.id !== userRef.current?.id) return;
      setUser(data.user);
      userRef.current = data.user;
      if (data.mediaUpdate) emitProfileMediaUpdate(data.mediaUpdate);
      invalidateCache();
    };
    return () => channel.close();
  }, []);

  // Fence notification delivery independently of the session/UI transition.
  const fencePush = useCallback(async () => {
    if (!/\bVANTAAndroid\b/.test(navigator.userAgent)) {
      const web = await import('@/lib/webPushHandoff');
      if (localStorage.getItem(web.WEB_PUSH_MANAGED)) {
        await web.setWebPushFence(null).catch(() => {});
        localStorage.removeItem(web.WEB_PUSH_OWNER);
      }
    }
    if (/\bVANTAAndroid\b/.test(navigator.userAgent)) {
      const native = await import('@/lib/nativePushHandoff');
      if (localStorage.getItem(native.NATIVE_PUSH_OWNER) || localStorage.getItem(native.NATIVE_HANDOFF_PENDING)) {
        await native.setNativePushFence(null).catch(() => {});
      }
    }
  }, []);

  // Clear session
  const clearSession = useCallback(async (alreadyFenced = false) => {
    clearOfflineHome();
    if (!alreadyFenced) await fencePush().catch(() => {});
    sessionGeneration.current++;
    needsRefresh.current = false;
    cancelAllRequests();
    disconnectAllSockets();
    invalidateCache();
    setToken(null);
    setRefreshToken(null);
    setUser(null);
    tokenRef.current = null;
    refreshTokenRef.current = null;
    userRef.current = null;
    if (DEVICE_ACCOUNT_PREVIEW) {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
      localStorage.removeItem(USER_STORAGE_KEY);
      for (const key of LEGACY_STORAGE_KEYS) localStorage.removeItem(key);
      return;
    }
    await storage.removeItem(TOKEN_STORAGE_KEY);
    await storage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
    await storage.removeItem(USER_STORAGE_KEY);
    for (const key of LEGACY_STORAGE_KEYS) await storage.removeItem(key);
  }, [fencePush]);

  // Refresh access token
  const refreshAccessToken = useCallback(async (currentRefreshToken: string) => {
    if (loggingOut.current) return null;
    if (refreshInFlightRef.current) return refreshInFlightRef.current;
    const generation = sessionGeneration.current;
    const currentUserId = userRef.current?.id;
    const stillCurrent = () => sessionGeneration.current === generation && userRef.current?.id === currentUserId;
    setIsRefreshing(true);
    const refreshPromise = (async () => {
      const executeRefresh = async () => {
        if (DEVICE_ACCOUNT_SWITCH_PILOT && localStorage.getItem(PENDING_DEVICE_SWITCH)) return null;
        let attemptedRefreshToken = currentRefreshToken;
        try {
          // Another tab may have rotated the token while this caller waited.
          const latestRefreshToken = await storage.getItem(REFRESH_TOKEN_STORAGE_KEY);
          if (!stillCurrent() || !latestRefreshToken) return null;
          if (latestRefreshToken !== currentRefreshToken) {
            // A different tab may have rotated or replaced the session. Never
            // replay its refresh token using credentials from an older login.
            return null;
          }
          attemptedRefreshToken = latestRefreshToken;
          const response = await authRefreshToken({ refreshToken: attemptedRefreshToken });
          if (!response.token || !response.refreshToken || !stillCurrent()) return null;
          if (await storage.getItem(REFRESH_TOKEN_STORAGE_KEY) !== attemptedRefreshToken || !stillCurrent()) return null;
          needsRefresh.current = false;
          invalidateCache();

          setToken(response.token);
          tokenRef.current = response.token;
          if (DEVICE_ACCOUNT_PREVIEW) {
            // Synchronous writes finish before any other tab sees storage events.
            localStorage.setItem(TOKEN_STORAGE_KEY, response.token);
            localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, response.refreshToken);
          } else await storage.setItem(TOKEN_STORAGE_KEY, response.token);

          if (response.refreshToken) {
            setRefreshToken(response.refreshToken);
            refreshTokenRef.current = response.refreshToken;
            if (!DEVICE_ACCOUNT_PREVIEW) await storage.setItem(REFRESH_TOKEN_STORAGE_KEY, response.refreshToken);
          }
          // Token rotation is not proof of current account eligibility. Reload
          // the owner profile without using cached eligibility or changing the
          // outcome of a successful token refresh during a temporary outage.
          try {
            const current = await apiGet<{ user: AuthUser }>('/api/auth/me', response.token, { skipCache: true });
            if (stillCurrent() && tokenRef.current === response.token && current.user &&
                (!currentUserId || current.user.id === currentUserId)) {
              userRef.current = current.user;
              setUser(current.user);
              await storage.setItem(USER_STORAGE_KEY, JSON.stringify(current.user));
            }
          } catch { /* recovery screen and subsequent refresh can retry */ }
          return response.token;
        } catch (error) {
          // Only a definitive 401 from the refresh endpoint invalidates the
          // session. Keep the stored session through outages/restarts.
          if (!stillCurrent()) return null;
          needsRefresh.current = true;
          if (error instanceof ApiError && error.statusCode === 401) {
            // A second tab may have rotated the token while this request was
            // in flight. Never erase a newer persisted session.
            const latestRefreshToken = await storage.getItem(REFRESH_TOKEN_STORAGE_KEY);
            if (stillCurrent() && latestRefreshToken === attemptedRefreshToken) {
              await clearSession();
              setError('Session expired. Please log in again.');
            }
          } else {
            console.warn('Token refresh temporarily unavailable');
          }
          return null;
        }
      };

      try {
        // Web Locks serializes refresh-token rotation across tabs and provider
        // remounts. Fall back to the in-tab single-flight guard where absent.
        if (typeof navigator !== 'undefined' && navigator.locks) {
          return await navigator.locks.request('vanta-auth-token-refresh', executeRefresh);
        }
        return await executeRefresh();
      } finally {
        setIsRefreshing(false);
        refreshInFlightRef.current = null;
      }
    })();
    refreshInFlightRef.current = refreshPromise;
    return refreshPromise;
  }, [clearSession]);

  const getAccessToken = useCallback(() => loggingOut.current ? null : tokenRef.current, []);
  const renewAccessToken = useCallback(async () => {
    const existing = refreshTokenRef.current || await storage.getItem(REFRESH_TOKEN_STORAGE_KEY);
    if (!existing) return null;
    return refreshAccessToken(existing);
  }, [refreshAccessToken]);

  // A moderation decision must be verified by the server, never inferred from
  // a historical appeal or a cached profile. Ignore responses from old sessions.
  const revalidateAccount = useCallback(async (): Promise<AuthUser | null> => {
    const activeToken = tokenRef.current;
    const generation = sessionGeneration.current;
    const currentId = userRef.current?.id;
    if (!activeToken || loggingOut.current) return null;
    const response = await apiGet<{ user: AuthUser }>('/api/auth/me', activeToken, { skipCache: true });
    if (generation !== sessionGeneration.current || activeToken !== tokenRef.current || loggingOut.current ||
        !response.user || (currentId && currentId !== response.user.id)) return null;
    const nextUser = response.user;
    userRef.current = nextUser;
    setUser(nextUser);
    invalidateCache();
    await storage.setItem(USER_STORAGE_KEY, JSON.stringify(nextUser));
    if (generation !== sessionGeneration.current || activeToken !== tokenRef.current || loggingOut.current) return null;
    return nextUser;
  }, []);

  // Restore session from storage
  const restoreSession = useCallback(async () => {
    try {
      if (DEVICE_ACCOUNT_SWITCH_PILOT) await recoverPendingPilotSwitch();
      const readMigrated = async (key: string, legacyKey: string) => {
        const current = await storage.getItem(key);
        if (current) return current;
        const legacy = await storage.getItem(legacyKey);
        if (legacy) await storage.setItem(key, legacy);
        return legacy;
      };
      const storedToken = await readMigrated(TOKEN_STORAGE_KEY, LEGACY_STORAGE_KEYS[0]);
      const storedRefreshToken = await readMigrated(REFRESH_TOKEN_STORAGE_KEY, LEGACY_STORAGE_KEYS[1]);
      const storedUser = await readMigrated(USER_STORAGE_KEY, LEGACY_STORAGE_KEYS[2]);

      if (DEVICE_ACCOUNT_PREVIEW && storedToken && storedUser) {
        let cached: AuthUser | null = null;
        try { cached = JSON.parse(storedUser); } catch { /* fail closed */ }
        if (!consistentSession(storedToken, storedRefreshToken, cached)) {
          setError('Saved session changed. Sign in again.');
          setIsLoading(false);
          return;
        }
      }
      if (storedToken || storedRefreshToken) {
        // Restore state from storage immediately
        if (storedToken) {
          setToken(storedToken);
          tokenRef.current = storedToken;
        }
        setRefreshToken(storedRefreshToken);
        refreshTokenRef.current = storedRefreshToken;
        if (storedUser) {
          try {
            const parsedUser: AuthUser = JSON.parse(storedUser);
            setUser(parsedUser);
            userRef.current = parsedUser;
          } catch {
            // The token can still be validated and the user reconstructed
            // from /me; do not destroy the session because cached UI data is
            // malformed.
          }
        }

        // Verify the access token when available. Refresh-only sessions are
        // recovered without manufacturing client-side authentication state.
        try {
          if (!storedToken) {
            const newToken = await refreshAccessToken(storedRefreshToken!);
            if (newToken) {
              const response = await authGetMe(newToken);
              if (response.user) {
                setUser(response.user);
                userRef.current = response.user;
                await storage.setItem(USER_STORAGE_KEY, JSON.stringify(response.user));
              }
            }
            setIsLoading(false);
            return;
          }
          const response = await authGetMe(storedToken);
          if (response.user) {
            setUser(response.user);
            userRef.current = response.user;
            await storage.setItem(USER_STORAGE_KEY, JSON.stringify(response.user));
          }
        } catch (error) {
          const statusCode = error instanceof ApiError ? error.statusCode : undefined;
          // An expired access token can be recovered. Transient failures keep
          // the persisted session and cached user available for retry.
          if (storedRefreshToken) {
            const newToken = await refreshAccessToken(storedRefreshToken);
            if (newToken || statusCode !== 401) {
              setIsLoading(false);
              return;
            }
          }
          if (statusCode === 401 && !refreshTokenRef.current) await clearSession();
        }

        setIsLoading(false);
        return;
      }
    } catch (error) {
      console.error('Failed to restore auth session', error);
      // A temporary storage/platform failure is not proof that the session is
      // invalid. Leave persisted credentials untouched for the next recovery.
    }

    // Only reach here if no stored token was found — mark loading as complete
    setIsLoading(false);
  }, [clearSession, refreshAccessToken]);

  // Login
  const login = useCallback(async (userData: AuthUser, accessToken: string, newRefreshToken?: string) => {
    if (signOutPending.current) throw new Error('Sign-out is still being secured. Try again shortly.');
    clearOfflineHome();
    sessionGeneration.current++;
    loggingOut.current = false;
    needsRefresh.current = false;
    if (userRef.current?.id !== userData.id) {
      cancelAllRequests();
      disconnectAllSockets();
    }
    invalidateCache();
    setToken(accessToken);
    setRefreshToken(newRefreshToken || null);
    setUser(userData);
    tokenRef.current = accessToken;
    refreshTokenRef.current = newRefreshToken || null;
    userRef.current = userData;
    setError(null);
    
    if (DEVICE_ACCOUNT_PREVIEW) {
      localStorage.setItem(TOKEN_STORAGE_KEY, accessToken);
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(userData));
      if (newRefreshToken) localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, newRefreshToken);
      else localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
      return;
    }
    await storage.setItem(TOKEN_STORAGE_KEY, accessToken);
    await storage.setItem(USER_STORAGE_KEY, JSON.stringify(userData));
    
    if (newRefreshToken) {
      await storage.setItem(REFRESH_TOKEN_STORAGE_KEY, newRefreshToken);
    } else {
      await storage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
    }
  }, []);

  const switchPilotAccount = useCallback(async (targetId: string) => {
    const source = userRef.current?.id;
    if (!DEVICE_ACCOUNT_SWITCH_PILOT || !source || loggingOut.current || source === targetId) throw new Error('Switch unavailable');
    await beginPilotSwitch(source, targetId, () => {
      clearOfflineHome(); sessionGeneration.current++; loggingOut.current = true;
      cancelAllRequests(); disconnectAllSockets(); invalidateCache();
      setSwitchingAccount(true);
      setCrossTabReloading(true);
    });
  }, []);

  // Logout
  const logout = useCallback(async () => {
    if (loggingOut.current) return;
    loggingOut.current = true;
    signOutPending.current = true;
    clearOfflineHome();
    setSigningOut(true);
    // Hide private content immediately. For a managed roster, choose the next
    // account before navigating; never send a valid multi-account roster through
    // ordinary logout, which would leave its active pointer stale.
    cancelAllRequests();
    disconnectAllSockets();
    invalidateCache();
    const generation = sessionGeneration.current;
    let closeLast = false;
    const sourceId = userRef.current?.id;
    if (deviceAccountsEligible(userRef.current) && sourceId) {
      try {
        await refreshInFlightRef.current;
        if (generation !== sessionGeneration.current) throw new Error('Account changed');
        const activeToken = tokenRef.current;
        if (!activeToken) throw new Error('Session unavailable');
        const roster = await getExistingDeviceRoster(activeToken);
        if (roster.activeId !== sourceId || generation !== sessionGeneration.current) throw new Error('Account changed');
        const target = roster.accounts.find(account => account.id !== sourceId && roster.switchableIds?.includes(account.id));
        if (target) {
          if (!DEVICE_ACCOUNT_SWITCH_PILOT || !await pilotPlatformReady()) throw new Error('Switch unavailable');
          await beginPilotSwitch(sourceId, target.id, () => {
            sessionGeneration.current++;
            cancelAllRequests(); disconnectAllSockets(); invalidateCache();
            setSwitchingAccount(true); setCrossTabReloading(true);
          }, true);
          return; // Handoff owns navigation, recovery and push registration.
        }
        if (roster.accounts.some(account => account.id !== sourceId)) throw new Error('No eligible saved account');
        closeLast = true;
      } catch (failure) {
        // Missing or already stale rosters cannot be handed over. A temporary
        // failure on a live roster must not silently invalidate other accounts.
        if (!(failure instanceof DeviceAccountApiError && ['NOT_INITIALIZED', 'ROSTER_STALE'].includes(failure.code ?? ''))) {
          loggingOut.current = false; signOutPending.current = false; setSigningOut(false);
          const message = 'Could not safely switch saved accounts. Check your connection and saved accounts, then try again.';
          setError(message); window.alert(message);
          return;
        }
      }
    }
    router.replace('/login');
    const fence = fencePush().then(() => true, () => false);
    try {
      // Let a rotation already in progress settle before revoking the latest token.
      await refreshInFlightRef.current;
      if (generation !== sessionGeneration.current) return;
      const activeToken = tokenRef.current;
      if (activeToken) {
        try {
          if (/\bVANTAAndroid\b/.test(navigator.userAgent)) {
            const native = window as Window & { __VANTA_NATIVE_FCM_TOKEN__?: string };
            if (native.__VANTA_NATIVE_FCM_TOKEN__) await unregisterDeviceByToken(native.__VANTA_NATIVE_FCM_TOKEN__, activeToken);
          } else {
            await unsubscribeAndUnregister(activeToken);
          }
        } catch { console.warn('Push unregister temporarily unavailable'); }
        try {
          if (closeLast) await closeLastDeviceAccount(activeToken);
          else await authLogout(activeToken);
        } catch { console.warn('Logout API call failed'); }
      }
      if (generation !== sessionGeneration.current) return;
      const fenced = await fence;
      if (generation !== sessionGeneration.current) return;
      await clearSession(fenced);
      setError(null);
    } finally {
      // Do not expose a new login until notification cleanup has settled.
      await fence;
      loggingOut.current = false;
      signOutPending.current = false;
      setSigningOut(false);
      router.replace('/login');
    }
  }, [clearSession, fencePush, router]);

  // Restore session on mount
  useEffect(() => {
    restoreSession();
  }, [restoreSession]);

  // API requests report an actual 401 here. Recover first; only the refresh
  // endpoint can conclude that the persistent session is genuinely invalid.
  useEffect(() => {
    const handleAuthExpired = (event: Event) => {
      const expiredToken = (event as CustomEvent<{ token?: string }>).detail?.token;
      // Ignore a late 401 from a request that used a token already replaced by
      // a successful refresh.
      if (loggingOut.current || !expiredToken || expiredToken !== tokenRef.current) return;
      needsRefresh.current = true;
      const generation = sessionGeneration.current;
      const storedRefreshToken = refreshTokenRef.current;
      if (storedRefreshToken) {
        void refreshAccessToken(storedRefreshToken);
      } else {
        // Storage can be populated before React commits provider state (login,
        // hydration, or a cross-tab rotation). Re-read it before concluding
        // that the persistent session is absent.
        void storage.getItem(REFRESH_TOKEN_STORAGE_KEY).then((persistedRefreshToken) => {
          if (generation !== sessionGeneration.current || expiredToken !== tokenRef.current || loggingOut.current) return;
          if (persistedRefreshToken) {
            setRefreshToken(persistedRefreshToken);
            refreshTokenRef.current = persistedRefreshToken;
            void refreshAccessToken(persistedRefreshToken);
          } else {
            void clearSession();
          }
        });
      }
    };
    window.addEventListener('vanta-auth-expired', handleAuthExpired);
    return () => window.removeEventListener('vanta-auth-expired', handleAuthExpired);
  }, [clearSession, refreshAccessToken]);

  // A development compile or short outage can make initial validation fail.
  // Keep the persistent session and retry when connectivity/app focus returns.
  useEffect(() => {
    const recoverPersistedSession = () => {
      if ((tokenRef.current && !needsRefresh.current) || !refreshTokenRef.current || refreshInFlightRef.current || loggingOut.current) return;
      void refreshAccessToken(refreshTokenRef.current);
    };
    window.addEventListener('online', recoverPersistedSession);
    window.addEventListener('focus', recoverPersistedSession);
    return () => {
      window.removeEventListener('online', recoverPersistedSession);
      window.removeEventListener('focus', recoverPersistedSession);
    };
  }, [refreshAccessToken]);

  // Refresh moderation state independently of token rotation.
  useEffect(() => {
    if (!token) return;
    let checking = false;
    const check = () => {
      if (checking || document.hidden || !navigator.onLine) return;
      checking = true;
      void revalidateAccount().catch(() => {}).finally(() => { checking = false; });
    };
    const restricted = (event: Event) => {
      if ((event as CustomEvent<{ token?: string }>).detail?.token === tokenRef.current) check();
    };
    const timer = window.setInterval(check, 30000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('vanta-auth-restricted', restricted);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('vanta-auth-restricted', restricted);
    };
  }, [token, revalidateAccount]);

  useEffect(() => {
    if (user?.status === 'SUSPENDED') disconnectAllSockets();
    if (user && (user.status !== 'ACTIVE' || user.ageEligibility !== 'adult')) clearOfflineHome();
  }, [user?.status, user?.ageEligibility]);

  // Set up token refresh interval
  useEffect(() => {
    if (!token || !refreshToken) return;

    const interval = setInterval(async () => {
      if (loggingOut.current || !navigator.onLine || document.hidden) return;
      await refreshAccessToken(refreshToken);
    }, REFRESH_TOKEN_INTERVAL);

    return () => clearInterval(interval);
  }, [token, refreshToken, refreshAccessToken]);

  // Handle public/private routes
  useEffect(() => {
    if (isLoading || signingOut) return;

    const accountRoute = pathname.startsWith('/account/');
    const accountStatus = user?.status || null;

    // Deactivated users can sign in only to cancel deletion or reactivate.
    // Keep them on the recovery screen instead of sending them into the app.
    if (['DEACTIVATED', 'SCHEDULED_FOR_DELETION'].includes(accountStatus || '') && pathname !== '/account/deactivated') {
      router.replace('/account/deactivated');
      return;
    }

    // Eligible suspended adults may browse the normal shell. Keep age-restricted
    // accounts on the notice/recovery surface rather than granting app access.
    if (accountStatus === 'SUSPENDED' && user?.ageEligibility !== 'adult' && !accountRoute && !['/terms', '/privacy', '/community-guidelines'].includes(pathname)) {
      router.replace('/account/suspended');
      return;
    }

    if (token && accountStatus === 'ACTIVE' && (user?.ageEligibility === 'required' || user?.ageEligibility === 'underage') && !accountRoute && !['/terms', '/privacy', '/community-guidelines'].includes(pathname)) {
      router.replace('/account/age-eligibility');
      return;
    }

    // Legal documents remain accessible to both signed-in and signed-out
    // users. Only anonymous/auth-entry routes bounce an authenticated user
    // into the product; redirecting /terms, /privacy and /community-guidelines
    // was making the Settings links appear to open Reels instead.
    const legalRoutes = ['/terms', '/privacy', '/community-guidelines'];
    const entryRoutes = ['/login', '/register', '/forgot-password', '/reset-password', '/'];
    // Public invitation shell reveals no community data until authentication.
    const isCommunityInvite = /^\/communities\/[^/]+\/?$/.test(pathname);
    const isPublicRoute = [...entryRoutes, ...legalRoutes, '/download'].includes(pathname) || isCommunityInvite || pathname.startsWith('/intent/');

    // A refresh token represents a recoverable persisted session. Do not turn
    // a temporary API/dev-server outage into a logout while recovery retries.
    if (!token && !refreshToken && !isPublicRoute) {
      if (!accountRoute) {
        const shared = sharedContentDestination(pathname + window.location.search);
        router.push(shared ? '/login?next=' + encodeURIComponent(shared) : '/login');
      }
    } else if (token && entryRoutes.includes(pathname) && (accountStatus !== 'SUSPENDED' || user?.ageEligibility === 'adult')) {
      const params = new URLSearchParams(window.location.search);
      const destination = params.get('redirect') || params.get('next') || '';
      // Preserve only a recognized shared destination after sign-in.
      router.replace(sharedContentDestination(destination) || '/reels');
    }
  }, [isLoading, signingOut, token, refreshToken, pathname, router, user]);

  useEffect(() => { if (token && !signingOut) router.prefetch('/login'); }, [router, token, signingOut]);

  return (
    <AuthContext.Provider
      value={{
        user: signingOut ? null : user,
        token: signingOut ? null : token,
        refreshToken: signingOut ? null : refreshToken,
        login,
        updateUser,
        logout,
        isLoading: isLoading || signingOut,
        error,
        setError,
        isRefreshing,
        getAccessToken,
        renewAccessToken,
        revalidateAccount,
        switchPilotAccount,
      }}
    >
      {signingOut && pathname !== '/login' && !switchingAccount ? (
        <div role="status" aria-live="polite" className="fixed inset-0 flex flex-col items-center justify-center gap-5 bg-[var(--background)] text-[var(--foreground)]">
          <div className="text-2xl font-semibold tracking-[0.24em]">VANTA</div>
          <LoaderCircle size={32} className="text-[var(--vanta-gold)] motion-safe:animate-spin" aria-hidden="true" />
          <p className="text-sm font-medium">Signing out…</p>
        </div>
      ) : crossTabReloading && switchingAccount && (pathname === '/profile' || pathname?.startsWith('/profile/')) ? (
        // Keep the source-account tree unmounted. The transition shows only
        // the same owner-neutral placeholders used by the destination profile.
        <div className="fixed inset-0 overflow-hidden bg-[var(--background)] pt-[var(--vanta-edge-safe-top,env(safe-area-inset-top,0px))]">
          <ProfileSkeleton switching />
          <div className="absolute inset-x-0 bottom-0 border-t border-[var(--border)] bg-[var(--nav-surface)] px-4 pb-[calc(1rem_+_var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom,0px)))] pt-4 text-center text-sm font-medium text-[var(--text-secondary)]">Switching accounts…</div>
        </div>
      ) : crossTabReloading ? (
        <div role="status" aria-live="polite" aria-busy="true" className="fixed inset-0 flex flex-col items-center justify-center gap-5 bg-[var(--background)] text-[var(--foreground)]">
          <div className="text-2xl font-semibold tracking-[0.24em]">VANTA</div>
          <LoaderCircle size={32} className="text-[var(--vanta-gold)] motion-safe:animate-spin" aria-hidden="true" />
          <p className="text-sm font-medium">{switchingAccount ? 'Switching accounts…' : 'Restoring your session…'}</p>
        </div>
      ) : <React.Fragment key={signingOut ? 'anonymous' : user?.id ?? 'anonymous'}>{children}</React.Fragment>}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
};

