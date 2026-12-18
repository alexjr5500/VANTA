'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/context/AuthContext';
import { apiGet } from '@/lib/apiClient';
import { isCelebrationKind, type ActiveCelebration } from '@/lib/celebrations';
import CelebrationCard from './CelebrationCard';
import { useCelebrationPreference } from './celebrationPreference';

type ActiveResponse = { serverNow: string; celebrations: ActiveCelebration[] };
const refreshMs = 60_000;

export default function CelebrationStrip() {
  const { token } = useAuth();
  const { enabled, key } = useCelebrationPreference();
  const [snapshot, setSnapshot] = useState<{ key: string | null; token: string; events: ActiveCelebration[] } | null>(null);
  useEffect(() => {
    setSnapshot(null);
    if (!enabled || !token || !key) return;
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
        const events = data.celebrations.filter(item =>
          item && isCelebrationKind(item.kind) && typeof item.id === 'string' &&
          typeof item.title === 'string' && typeof item.greeting === 'string' &&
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
      finally { if (request === controller) request = undefined; }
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
  }, [enabled, key, token]);
  if (!enabled || !token || !snapshot || snapshot.key !== key || snapshot.token !== token || !snapshot.events.length) return null;
  return <section aria-label="Seasons & Celebrations" className="mb-4 space-y-2">
    <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-semibold">Celebrations</h2><Link href="/settings/appearance" className="min-h-11 content-center rounded-md px-2 text-xs text-[var(--active-bright)] focus-visible:ring-2 focus-visible:ring-[var(--active)]">Preferences</Link></div>
    {snapshot.events.map(event => <CelebrationCard key={event.id} event={event} />)}
  </section>;
}
