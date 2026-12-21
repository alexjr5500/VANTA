'use client';


import { blockSuspendedAction } from '@/lib/suspensionActions';
import { useCallback, useEffect, useState, useRef } from 'react';
import { readDefaultSection } from '@/lib/defaultSection';
import { useRouter } from 'next/navigation';
import { Radio, RefreshCw, Users, WifiOff, Heart, TrendingUp, Sparkles } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { apiGet } from '@/lib/apiClient';
import LiveStreamCard from '@/components/live/LiveStreamCard';
import { cn } from '@/lib/utils';

type LiveTab = 'forYou' | 'following' | 'popular';

interface StreamHost {
  id: string;
  username: string;
  fullName?: string | null;
  avatar?: string | null;
  verified?: boolean;
}

interface LiveStream {
  id: string;
  title: string;
  description?: string | null;
  thumbnailUrl?: string | null;
  viewerCount: number;
  status: string;
  active: boolean;
  categoryName?: string | null;
  startedAt?: string | null;
  allowGifts?: boolean;
  host: StreamHost;
  category?: { name: string } | null;
  _count?: { viewers?: number; giftEvents?: number };
}

const TABS: { id: LiveTab; label: string; icon: typeof Sparkles }[] = [
  { id: 'forYou', label: 'For you', icon: Sparkles },
  { id: 'following', label: 'Following', icon: Heart },
  { id: 'popular', label: 'Popular', icon: TrendingUp },
];

export default function LivePage() {
  const { token } = useAuth();
  const router = useRouter();
  const [tab, setTab] = useState<LiveTab>('forYou');
  const [sectionReady, setSectionReady] = useState(false);
  const requestId = useRef(0);
  const activeRequest = useRef<AbortController | null>(null);
  const lastRefresh = useRef(0);
  const [loadedScope, setLoadedScope] = useState<{ tab: LiveTab; token: typeof token } | null>(null);
  useEffect(() => { setTab(readDefaultSection('live')); setSectionReady(true); }, []);
  const [streams, setStreams] = useState<LiveStream[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async (active: LiveTab, silent = false, force = false) => {
    if (!sectionReady) return;
    if (silent && activeRequest.current) return;
    activeRequest.current?.abort();
    const request = ++requestId.current;
    if (!token) {
      setStreams([]);
      setLoadedScope(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    activeRequest.current = controller;
    lastRefresh.current = Date.now();
    if (!silent) {
      setLoading(true);
      setLoadError(false);
    }
    try {
      const endpoint = active === 'following'
        ? '/api/live/following?limit=24'
        : `/api/live/discover?limit=24&sort=${active === 'popular' ? 'popular' : 'trending'}`;
      const data = await apiGet<any>(endpoint, token, { skipCache: silent || force, cacheTTL: 15_000, signal: controller.signal });
      const items: LiveStream[] = Array.isArray(data)
        ? data
        : data?.items || data?.streams || data?.data || [];
      if (request !== requestId.current) return;
      setStreams(Array.isArray(items) ? items : []);
      setLoadedScope({ tab: active, token });
      setLoadError(false);
    } catch {
      if (!controller.signal.aborted && !silent && request === requestId.current) setLoadError(true);
    } finally {
      if (activeRequest.current === controller) activeRequest.current = null;
      if (request === requestId.current && !controller.signal.aborted) setLoading(false);
    }
  }, [token, sectionReady]);

  useEffect(() => {
    void load(tab);
    return () => {
      requestId.current++;
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [load, tab]);

  useEffect(() => {
    const refreshVisible = () => { if (!document.hidden && Date.now() - lastRefresh.current >= 30_000) void load(tab, true); };
    const id = window.setInterval(refreshVisible, 30_000);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', refreshVisible); };
  }, [load, tab]);

  const scoped = loadedScope?.tab === tab && loadedScope.token === token;
  const visibleStreams = scoped ? streams : [];
  const busy = loading || (!!token && !scoped && !loadError);

  return (
    <main
      data-vanta-page="live" className="mx-auto min-w-0 w-full space-y-5 pb-24"
    >
      <header className="sticky top-0 z-30 -mx-4 flex h-14 w-[calc(100%+2rem)] items-center gap-0 border-b border-white/[.07] bg-[var(--header-surface)] px-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold tracking-tight text-white">Live</h1>
        </div>
        <button
          type="button"
          onClick={() => { if (!blockSuspendedAction()) router.push('/live/go-live'); }}
          className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full bg-theme-accent-classic px-4 text-xs font-bold text-black transition hover:bg-theme-accent-soft active:scale-[.98]"
        >
          <Radio size={14} /> Go live
        </button>
      </header>

      <div className="flex items-center gap-1 rounded-xl border border-white/[.07] bg-[var(--surface)] p-1" role="tablist" aria-label="Live streams">
        {TABS.map(({ id, label, icon: Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(id)}
              className={cn(
                'flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg px-1.5 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-theme-accent-classic',
                active ? 'bg-[var(--surface-active)] text-theme-accent-light' : 'text-white/45 hover:text-white/80',
              )}
            >
              <Icon size={13} className={active ? 'text-theme-accent-light' : 'text-current'} />
              {label}
            </button>
          );
        })}
      </div>

      {busy && (
        <div role="status" aria-label="Loading live streams" aria-busy="true" className="grid grid-cols-2 gap-3 max-[320px]:grid-cols-1 lg:grid-cols-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="motion-safe:animate-pulse">
              <div className="aspect-[3/4] rounded-xl bg-[var(--surface-active)]" />
              <div className="mt-3 h-3 w-2/3 rounded bg-white/[.06]" />
              <div className="mt-2 h-3 w-1/3 rounded bg-white/[.04]" />
            </div>
          ))}
        </div>
      )}

      {!busy && loadError && (
        <section role="alert" className="flex min-h-[240px] flex-col items-center justify-center rounded-xl border border-white/[.08] bg-[var(--surface)] px-5 text-center">
          <WifiOff size={22} className="text-white/35" />
          <h2 className="mt-4 text-base font-semibold text-white">Live isn’t available right now</h2>
          <p className="mt-1.5 max-w-xs text-sm text-[var(--text-secondary)]">Check your connection and try again.</p>
          <button type="button" onClick={() => void load(tab, false, true)} className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-4 py-2.5 text-xs font-bold text-black transition hover:bg-white/90">
            <RefreshCw size={13} /> Try again
          </button>
        </section>
      )}

      {!busy && !loadError && visibleStreams.length === 0 && (
        <section role="status" className="flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-white/[.08] bg-[var(--surface)] px-5 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-full bg-white/[.05] text-white/50">
            {tab === 'following' ? <Heart size={20} /> : <Users size={20} />}
          </span>
          <h2 className="mt-4 text-base font-semibold text-white">
            {tab === 'following' ? 'No one you follow is live' : tab === 'popular' ? 'Nothing popular right now' : 'No one is live right now'}
          </h2>
          <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-[var(--text-secondary)]">
            {tab === 'following' ? 'When creators you follow start streaming, you’ll find them here.' : 'Start a stream and be the first to show up here.'}
          </p>
          <button type="button" onClick={() => { if (!blockSuspendedAction()) router.push('/live/go-live'); }} className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-full bg-theme-accent-classic px-5 text-xs font-bold text-black transition hover:bg-theme-accent-soft">
            <Radio size={14} /> Go live
          </button>
        </section>
      )}

      {!busy && !loadError && visibleStreams.length > 0 && (
        <section aria-label="Live now">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Live now</h2>
            <span className="flex items-center gap-2"><span className="text-[11px] tabular-nums text-white/50">{visibleStreams.length} {visibleStreams.length === 1 ? 'stream' : 'streams'}</span><button type="button" aria-label="Refresh live streams" onClick={() => void load(tab, true)} className="grid h-11 w-11 place-items-center rounded-full bg-[var(--surface)] text-white/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-theme-accent-classic"><RefreshCw size={15} /></button></span>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-5 max-[320px]:grid-cols-1 lg:grid-cols-3">
            {visibleStreams.map((stream) => (
              <LiveStreamCard key={stream.id} stream={stream} portrait />
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
