'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { apiGet } from '@/lib/apiClient';
import { isCelebrationKind, type ActiveCelebration } from '@/lib/celebrations';
import { useCelebrationPreference } from './celebrationPreference';

type ActiveResponse = { serverNow: string; celebrations: ActiveCelebration[] };
const refreshMs = 60_000;

type CelebrationContextValue = ReturnType<typeof useCelebrationPreference> & { events: ActiveCelebration[]; loading: boolean };
const CelebrationContext = createContext<CelebrationContextValue | null>(null);
export function useCelebrations() {
  const context = useContext(CelebrationContext);
  if (!context) throw new Error('CelebrationProvider is missing');
  return context;
}

// A single feed-scoped request powers greetings, home branding and Discover's
// logo. No polling in chat, Reels, payments, login, admin or other task flows.
export function CelebrationProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { token, user, isLoading } = useAuth();
  const preference = useCelebrationPreference();
  const { enabled, key } = preference;
  // Own profile only: the decorative frame is local and never implies that
  // another account has opted into a cultural or religious celebration.
  const ownProfile = pathname === '/profile' || Boolean(user?.username && pathname === '/profile/' + encodeURIComponent(user.username));
  const surface = pathname === '/home' || pathname === '/discover' || pathname?.startsWith('/discover/celebration/') || ownProfile;
  const eligible = !!(surface && !isLoading && user?.status === 'ACTIVE' && user.ageEligibility !== 'underage' && user.ageEligibility !== 'required');
  const [settledToken, setSettledToken] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<{ key: string | null; token: string; events: ActiveCelebration[] } | null>(null);
  useEffect(() => {
    setSnapshot(null);
    setSettledToken(null);
    if (!eligible || !enabled || !token || !key) return;
    let stopped = false;
    let request: AbortController | undefined;
    let expiry: number | undefined;
    const clear = () => { if (expiry !== undefined) window.clearTimeout(expiry); expiry = undefined; };
    const load = async () => {
      if (stopped || request || document.visibilityState !== 'visible' || !navigator.onLine) return;
      const controller = new AbortController();
      request = controller;
      const started = performance.now();
      try {
        const data = await apiGet<ActiveResponse>('/api/settings/celebrations/active', token, { skipCache: true, signal: controller.signal });
        if (stopped || controller.signal.aborted || document.visibilityState !== 'visible' || !navigator.onLine) return;
        clear();
        const serverTime = Date.parse(data.serverNow);
        const now = serverTime + Math.max(0, performance.now() - started);
        if (!Number.isFinite(now) || !Array.isArray(data.celebrations)) throw new Error('Invalid celebration response');
        const events = data.celebrations.slice(0, 50).filter(item =>
          item && isCelebrationKind(item.kind) && typeof item.id === 'string' &&
          typeof item.title === 'string' && typeof item.greeting === 'string' &&
          (item.postGreeting === undefined || typeof item.postGreeting === 'string') &&
          Date.parse(item.endsAt) > now);
        const received = performance.now();
        const publish = () => {
          if (stopped || document.visibilityState !== 'visible' || !navigator.onLine) { setSnapshot(null); return; }
          const current = now + Math.max(0, performance.now() - received);
          const visible = events.filter(event => Date.parse(event.endsAt) > current);
          setSnapshot({ key, token, events: visible });
          if (visible.length) expiry = window.setTimeout(publish, Math.min(refreshMs, Math.max(1, Math.min(...visible.map(event => Date.parse(event.endsAt) - current)))));
        };
        publish();
      } catch { if (!stopped && !controller.signal.aborted) { clear(); setSnapshot(null); } }
      finally {
        if (request === controller) request = undefined;
        if (!stopped && !controller.signal.aborted) setSettledToken(token);
      }
    };
    const visibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) void load();
      else { request?.abort(); request = undefined; clear(); setSnapshot(null); }
    };
    const timer = window.setInterval(() => void load(), refreshMs);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('online', visibility);
    window.addEventListener('offline', visibility);
    void load();
    return () => {
      stopped = true; request?.abort(); clear(); window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('online', visibility);
      window.removeEventListener('offline', visibility);
    };
  }, [eligible, enabled, key, token]);
  const events = eligible && enabled && token && snapshot && snapshot.key === key && snapshot.token === token ? snapshot.events : [];
  const loading = eligible && enabled && !!token && token !== settledToken;
  return <CelebrationContext.Provider value={{ ...preference, events, loading }}>{children}</CelebrationContext.Provider>;
}
