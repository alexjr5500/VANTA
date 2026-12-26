'use client';

import { blockSuspendedAction } from '@/lib/suspensionActions';

import HomeChristmasSnow from '@/components/celebrations/HomeChristmasSnow';
import { useCelebrations } from '@/components/celebrations/CelebrationProvider';
import { useAccessibility } from '@/context/AccessibilityContext';
import ScreenFeedback from '@/components/ui/ScreenFeedback';

import DeleteConfirmDialog from '@/components/ui/DeleteConfirmDialog';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import PostPublishProgress from '@/components/upload/PostPublishProgress';
import { readDefaultSection } from '@/lib/defaultSection';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Bookmark, ChevronRight, Eye, Gift, Heart, Image as ImageIcon, Loader2,
  MoreHorizontal, Plus, Radio, RefreshCw, Share2,
  SlidersHorizontal, Sparkles, Trash2, Users, WifiOff, X,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import SuspensionFeedNotice from '@/components/SuspensionFeedNotice';
import { createPortal } from 'react-dom';
import { useAuth } from '@/context/AuthContext';
import { apiDelete, apiGet, apiPost, apiPut } from '@/lib/apiClient';
import { ApiError } from '@/lib/api';
import { offlineScope, matchesOfflineScope, decodeOfflinePreview, saveOfflinePreview, readOfflinePreview, pendingOfflineIntents, queueOfflineIntent, acknowledgeOfflineIntent, offlineIntentPath, clearOfflineHome, type OfflineRow, type OfflineAction } from '@/lib/offlineHome';
import { startVisiblePolling } from '@/lib/visiblePolling';
import { useContentPrefs } from '@/lib/useContentPrefs';
import { useConstrainedNetwork } from '@/lib/useConstrainedNetwork';
import { feedPaginationMargin } from '@/lib/networkBudget';
import { createSocket } from '@/lib/socketClient';
import { useToast } from '@/components/ui/Toast';
import { openHomeProfilePostShare } from '@/lib/homeProfilePostShare';
import { canDownloadPostVideo, downloadPostVideo } from '@/lib/postVideoDownload';
import Avatar from '@/components/ui/Avatar';
import StoryTray from '@/components/story/StoryTray';
import LivePreviewImage from '@/components/live/LivePreviewImage';
import { openStatusFilePicker } from '@/components/story/StoryComposer';
import VerificationBadge from '@/components/ui/VerificationBadge';
import GlobalSearch from '@/components/search/GlobalSearch';
import PostMedia from '@/components/social/PostMedia';
import FeedPostCard from '@/components/social/FeedPostCard';
import { FeedHome, useFeedHomes } from '@/components/homes/FeedHomes';
import { listingSlots } from '@/lib/homeFeedListings';
import { insertHomeSuggestions, peoplePosition } from '@/lib/homePeoplePlacement';
import PeopleSuggestions from '@/components/social/PeopleSuggestions';
import CommentPanel from '@/components/social/CommentPanel';
import FeedPostMoreSheet from '@/components/social/FeedPostMoreSheet';
import FeedPostRepostSheet from '@/components/social/FeedPostRepostSheet';
import GiftPicker, { GiftCatalogItem } from '@/components/social/GiftPicker';
import GiftPickerBoundary from '@/components/social/GiftPickerBoundary';
import { normalizeGiftCatalog } from '@/lib/giftCatalog';
import { cn } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import { library, rankPage, signal } from '@/lib/mediaLibrary';
import { cleanId, isVideoItem, actionEndpointFor, detailPathFor } from '@/lib/feedIdentity';
import { useContentCreation } from '@/components/create/ContentCreationContext';
import PullToRefresh from '@/components/ui/PullToRefresh';

type Item = Record<string, any>;
type FeedTab = 'forYou' | 'following' | 'latest';

// One in-memory, account-scoped snapshot for the immediate return from Status.
// No localStorage, cross-account reuse, or persisted private feed content.
type StatusReturn = { account: string; token: string; expires: number; tab: FeedTab; items: Item[]; live: Item[]; seed: string; cursor?: string; hasMore: boolean; top: number };
let statusReturn: StatusReturn | null = null;

const formatCount = (value = 0) => value >= 1e6 ? `${(value / 1e6).toFixed(1)}M` : value >= 1e3 ? `${(value / 1e3).toFixed(1)}K` : String(value);
const unwrap = (data: any): Item[] => Array.isArray(data) ? data : data?.items || data?.data || data?.streams || data?.stories || data?.gifts || [];
const getAuthor = (item: Item) => item.author || item.user || item.creator || item.host || {};
const mediaUrl = (item: Item) => resolveMediaUrl(item.media || item.mediaUrl || item.image || item.thumbnail || item.coverUrl || item.playbackUrl);

/**
 * Normalize the `/api/stories` response into per-user groups. A user must have
 * exactly one story tray entry no matter how many stories they posted, so we
 * key by USER/OWNER â€” never by story id. Also tolerates the legacy flat shape.
 */
function buildStoryGroups(raw: Item[]): Array<{ user: Item; stories: Item[]; hasUnviewed: boolean }> {
  const groups: Array<{ user: Item; stories: Item[]; hasUnviewed: boolean }> = [];
  const byUser = new Map<string, { user: Item; stories: Item[]; hasUnviewed: boolean }>();
  for (const entry of raw || []) {
    if (Array.isArray(entry?.stories)) {
      const user = entry.user || entry.author || {};
      const id = user.id || entry.userId || entry.ownerId;
      const key = String(id || JSON.stringify(user));
      let group = byUser.get(key);
      if (!group) { group = { user, stories: [], hasUnviewed: Boolean(entry.hasUnviewed) }; byUser.set(key, group); groups.push(group); }
      for (const story of entry.stories || []) {
        group.stories.push(story);
        if (story && !story.viewed) group.hasUnviewed = true;
      }
    } else if (entry?.id && entry?.mediaUrl) {
      const user = entry.user || entry.author || {};
      const id = user.id || entry.userId;
      const key = String(id || entry.id);
      let group = byUser.get(key);
      if (!group) { group = { user, stories: [], hasUnviewed: Boolean(!entry.viewed) }; byUser.set(key, group); groups.push(group); }
      group.stories.push(entry);
      if (entry && !entry.viewed) group.hasUnviewed = true;
    }
  }
  return groups;
}

const HOME_FEED_TABS: ReadonlyArray<readonly [FeedTab, string]> = [
  ['latest', 'Latest'],
  ['forYou', 'For you'],
  ['following', 'Following'],
];

type HomeFeedOption = 'latest' | 'vai' | 'homes';
const HOME_FEED_OPTIONS: ReadonlyArray<readonly [HomeFeedOption, string]> = [
  ['latest', 'Latest'],
  ['vai', 'V-ai'],
  ['homes', 'Homes'],
];

function HomeFeedNavigation({ tab, onChange, onOption }: { tab: FeedTab; onChange: (tab: FeedTab) => void; onOption: (option: HomeFeedOption) => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const tabStyle = (active: boolean) => cn(
    'relative flex min-h-11 min-w-0 items-center justify-center px-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-[var(--vanta-gold)]',
    active ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
  );
  const indicator = <span aria-hidden="true" className="absolute bottom-0 left-1/2 h-[3px] w-10 max-w-full -translate-x-1/2 rounded-full bg-[var(--vanta-gold)]" />;

  return (
    <nav aria-label="Feed filters" className="relative z-10 mb-1 flex items-stretch border-b border-[var(--border)] bg-[var(--background)]">
      {HOME_FEED_TABS.map(([id, label]) => (
        <button key={id} type="button" aria-pressed={tab === id} className={cn(tabStyle(tab === id), 'flex-1')} onClick={() => { setOpen(false); onChange(id); }}>
          {label}{tab === id && indicator}
        </button>
      ))}
      <div ref={rootRef} className="relative flex shrink-0" onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}>
        <button ref={triggerRef} type="button" aria-label="Feed options" aria-expanded={open} aria-controls="home-feed-options" className={cn(tabStyle(false), 'gap-1 min-w-11 px-3')} onClick={() => setOpen(value => !value)}>
          <SlidersHorizontal size={17} aria-hidden="true" />
        </button>
        <div data-vanta-origin-menu id="home-feed-options" hidden={!open} className="absolute right-0 top-full mt-1 w-44 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-1 text-[var(--text-primary)] shadow-none">
          <p className="px-3 py-2 text-xs font-semibold text-[var(--text-secondary)]">Feed options</p>
          {HOME_FEED_OPTIONS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tab === id} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-3 text-left text-sm hover:bg-[var(--background)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--vanta-gold)]" onClick={() => { onOption(id); setOpen(false); triggerRef.current?.focus(); }}>
              <span>{label}</span>
              <span aria-hidden="true" className={cn('h-4 w-4 shrink-0 rounded-full border', tab === id ? 'border-[var(--vanta-gold)] bg-[var(--vanta-gold)] ring-2 ring-inset ring-[var(--surface)]' : 'border-[var(--text-secondary)]')} />
            </button>
          ))}
        </div>
      </div>
    </nav>
  );
}

function FeedSkeleton() {
  return (
    <div className="divide-y divide-[var(--border)]" role="status" aria-label="Loading feed" aria-busy="true">
      {[1, 2, 3].map(index => (
        <div key={index} className="px-1 py-4" aria-hidden="true">
          <div className="flex items-center gap-3">
            <div className="vanta-skeleton h-11 w-11 rounded-full" />
            <div className="space-y-2">
              <div className="vanta-skeleton h-3 w-32 rounded" />
              <div className="vanta-skeleton h-2.5 w-20 rounded" />
            </div>
          </div>
          <div className="mt-3 space-y-2">
            <div className="vanta-skeleton h-3 w-4/5 rounded" />
            <div className="vanta-skeleton h-3 w-3/5 rounded" />
          </div>
          <div className="vanta-skeleton mt-3 aspect-[3/2] rounded-lg" />
          <div className="mt-3 flex gap-5">
            {[0, 1, 2, 3].map(action => <div key={action} className="vanta-skeleton h-4 w-10 rounded" />)}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function HomePage() {
  const { token, user, getAccessToken, revalidateAccount } = useAuth();
  const { events, key: celebrationAccountKey } = useCelebrations();
  const { reducedMotion, highContrast } = useAccessibility();
  const christmas = events.find(event => event.kind === 'christmas');
  const christmasScope = christmas && celebrationAccountKey
    ? celebrationAccountKey + ':' + christmas.id
    : null;
  const showChristmas = !!christmasScope && !highContrast;
  const router = useRouter();
  const toast = useToast();
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const downloadPost = async (target: Item) => { if (downloadingId) return; setDownloadingId(target.id); await downloadPostVideo(target, toast, p => { setDownloadProgress(p); if (p === null) setDownloadingId(null); }); };
  const { openPostModal, openStoryModal, openQuotePost } = useContentCreation();
  const [tab, setTab] = useState<FeedTab>('forYou');
  const [sectionReady, setSectionReady] = useState(false);
  const skipRestoredFetch = useRef(false);
  const restoreTop = useRef<number | null>(null);
  const initializedAccount = useRef<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [live, setLive] = useState<Item[]>([]);
  const [storyRefreshKey, setStoryRefreshKey] = useState(0);
  // Per-session feed seed. A stable seed keeps pagination consistent within a
  // visit; a refresh generates a NEW seed so the discovery content reorders.
  const feedSeedRef = useRef(Math.random().toString(36).slice(2, 10));
  const [cursor, setCursor] = useState<string>();
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [error, setError] = useState('');
  const [online, setOnline] = useState(true);
  const scope = offlineScope(token, user);
  const [offlineRows, setOfflineRows] = useState<OfflineRow[]>([]);
  const [offlineViewKey, setOfflineViewKey] = useState('');
  const currentOfflineKey = scope && JSON.stringify([scope, tab]);
  const previewRows = currentOfflineKey && offlineViewKey === currentOfflineKey ? offlineRows : [];
  const [offlinePending, setOfflinePending] = useState(0);
  const [syncingOffline, setSyncingOffline] = useState(false);
  const syncLock = useRef(false);
  const nextSyncAt = useRef(0);
  const refreshOfflineState = useCallback(() => {
    if (!scope || !matchesOfflineScope(getAccessToken(), scope)) { setOfflineViewKey(''); setOfflineRows([]); setOfflinePending(0); return; }
    const prefs = library(user?.id || '');
    setOfflineRows(readOfflinePreview(scope, tab).filter(row => !prefs.hidden.includes(row.authorId) && !prefs.dismissed.includes(row.kind === 'reel' ? '/reels/' + row.id : '/post/' + row.id)));
    setOfflinePending(pendingOfflineIntents(scope).length);
    setOfflineViewKey(JSON.stringify([scope, tab]));
  }, [scope, tab, user?.id, getAccessToken]);
  useEffect(() => {
    refreshOfflineState();
    const timer = window.setInterval(refreshOfflineState, 10_000);
    return () => window.clearInterval(timer);
  }, [refreshOfflineState, online]);
  const { prefs: mediaPrefs, hydrated: mediaPrefsReady } = useContentPrefs();
  const constrainedNetwork = useConstrainedNetwork();
  const paginationMargin = feedPaginationMargin(mediaPrefsReady, mediaPrefs.lowerData, constrainedNetwork);
  const [giftFor, setGiftFor] = useState<Item>();
  const [reelCommentsFor, setReelCommentsFor] = useState<Item>();
  const [repostFor, setRepostFor] = useState<Item>();
  const [repostBusy, setRepostBusy] = useState(false);
  const repostLock = useRef(false);
  const [moreFor, setMoreFor] = useState<Item>();
  const shareHandledRef = useRef(false);
  const [deletePostFor, setDeletePostFor] = useState<Item>();
  const [deletePostSending, setDeletePostSending] = useState(false);
  const [gifts, setGifts] = useState<GiftCatalogItem[]>([]);
  const [balance, setBalance] = useState(0);
  const [giftLoading, setGiftLoading] = useState(false);
  const [giftError, setGiftError] = useState('');
  const sentinel = useRef<HTMLDivElement>(null);
  const pageScrollRef = useRef<HTMLDivElement>(null);
  const pendingActionsRef = useRef(new Set<string>());
  const feedRequest = useRef(0);
  const feedBusy = useRef(false);
  useEffect(() => {
    if (!token || !user?.id) { initializedAccount.current = null; setSectionReady(false); return; }
    if (initializedAccount.current === user.id) return;
    initializedAccount.current = user.id;
    const saved = statusReturn;
    statusReturn = null;
    if (saved && saved.account === user.id && saved.token === token && saved.expires > Date.now()) {
      setTab(saved.tab);
      const prefs = library(user.id);
      setItems(saved.items.filter(item => !prefs.hidden.includes(getAuthor(item).id) && !prefs.dismissed.includes(detailPathFor(item))));
      setLive(saved.live);
      setCursor(saved.cursor);
      setHasMore(saved.hasMore);
      feedSeedRef.current = saved.seed;
      restoreTop.current = saved.top;
      skipRestoredFetch.current = true;
      setLoading(false);
    } else {
      skipRestoredFetch.current = false;
      setTab(readDefaultSection('timeline'));
    }
    setSectionReady(true);
  }, [token, user?.id]);

  const rememberStatusReturn = useCallback(() => {
    if (!token || !user?.id || loading || !items.length) return;
    statusReturn = { account: user.id, token, expires: Date.now() + 5 * 60 * 1000, tab, items, live, seed: feedSeedRef.current, cursor, hasMore, top: pageScrollRef.current?.scrollTop ?? 0 };
  }, [token, user?.id, loading, items, live, tab, cursor, hasMore]);

  useEffect(() => {
    if (!sectionReady || loading || restoreTop.current === null) return;
    const top = restoreTop.current;
    const frame = window.requestAnimationFrame(() => {
      if (pageScrollRef.current) pageScrollRef.current.scrollTop = top;
      restoreTop.current = null;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [sectionReady, loading, items]);

  useEffect(() => {
    const root = pageScrollRef.current;
    if (!root) return;
    root.addEventListener('click', rememberStatusReturn, true);
    return () => root.removeEventListener('click', rememberStatusReturn, true);
  }, [rememberStatusReturn]);

  const fetchFeed = useCallback(async (reset = true, requestedCursor?: string, nextSeed?: string) => {
    if (!token || !sectionReady || (!reset && feedBusy.current)) return;
    if (!navigator.onLine) { if (reset) setLoading(false); return; }
    const request = ++feedRequest.current;
    feedBusy.current = true;
    reset ? setLoading(true) : setLoadingMore(true);
    if (reset) { setError(''); setLoadMoreError(false); }
    else setLoadMoreError(false);
    try {
      const query = new URLSearchParams({ limit: '12' });
      if (requestedCursor) query.set('cursor', requestedCursor);
      if (reset && scope) { query.set('offlinePreview', '1'); query.set('offlinePreviewFormat', 'refs-v1'); }
      // Only the mixed home feed is seed-rotated; the Following tab is chronological.
      const seedToUse = nextSeed ?? feedSeedRef.current;
      if (tab !== 'following') query.set('seed', seedToUse);
      const endpoint = tab === 'following' ? '/api/feed' : '/api/feed/home';
      const data = await apiGet<any>(`${endpoint}?${query}`, token, nextSeed ? { skipCache: true } : { cacheTTL: 3000 });
      if (request !== feedRequest.current) return;
      if (reset && scope && matchesOfflineScope(getAccessToken(), scope)) {
        saveOfflinePreview(scope, tab, decodeOfflinePreview(data));
        refreshOfflineState();
      }
      const incoming: Item[] = unwrap(data).map((item): Item => ({ ...item, liked: typeof item.liked === 'boolean' ? item.liked : typeof item.isLiked === 'boolean' ? item.isLiked : false, likes: item.likes ?? item.likesCount ?? item._count?.likes ?? 0 }));
      const prefs = library(user?.id || '');
      const eligible = incoming.filter(item => !prefs.hidden.includes(getAuthor(item).id) && !prefs.dismissed.includes(detailPathFor(item)));
      const next = tab === 'forYou' ? [
        ...eligible.filter(item => item.type === 'live'),
        ...rankPage(eligible.filter(item => item.type !== 'live'), prefs, detailPathFor, item => getAuthor(item).id),
      ] : eligible;
      setItems(previous => {
        if (reset) return next;
        const ids = new Set(previous.map(item => item.id));
        return [...previous, ...next.filter(item => { if (ids.has(item.id)) return false; ids.add(item.id); return true; })];
      });
      setCursor(data?.nextCursor);
      setHasMore(Boolean(data?.nextCursor));
    } catch { if (request === feedRequest.current) { if (reset) setError("Couldn't load your feed."); else setLoadMoreError(true); } }
    finally { if (request === feedRequest.current) { feedBusy.current = false; setLoading(false); setLoadingMore(false); } }
  }, [token, tab, sectionReady, user?.id, scope, getAccessToken, refreshOfflineState]);

  // Explicit refresh: start a NEW feed session (new seed) so the discovery
  // content reorders, and refresh the story tray too.
  const refreshFeed = useCallback(async () => {
    const nextSeed = Math.random().toString(36).slice(2, 10);
    feedSeedRef.current = nextSeed;
    setCursor(undefined);
    setHasMore(true);
    setStoryRefreshKey(key => key + 1);
    await fetchFeed(true, undefined, nextSeed);
  }, [fetchFeed]);

  useEffect(() => {
    const published = () => { feedRequest.current += 1; feedBusy.current = false; void refreshFeed(); };
    window.addEventListener('vanta-post-published', published);
    return () => window.removeEventListener('vanta-post-published', published);
  }, [refreshFeed]);

  useEffect(() => {
    if (!sectionReady || !token) return;
    if (skipRestoredFetch.current) { skipRestoredFetch.current = false; return; }
    setItems([]); setCursor(undefined); setHasMore(true); void fetchFeed(true);
    return () => { feedRequest.current += 1; feedBusy.current = false; };
  }, [fetchFeed, sectionReady, token]);
  useEffect(() => { const on = () => setOnline(true); const off = () => setOnline(false); setOnline(navigator.onLine); addEventListener('online', on); addEventListener('offline', off); return () => { removeEventListener('online', on); removeEventListener('offline', off); }; }, []);
  useEffect(() => {
    if (!token || user?.status === 'SUSPENDED') return;
    const socket = createSocket(token, 'home-social');
    const update = (data: any) => setItems(previous => previous.map(item => item.id === data.postId ? {
      ...item,
      likes: data.likes ?? item.likes,
      shares: data.shares ?? item.shares,
      comments: data.commentCount ?? item.comments,
      // The server broadcasts the actor and their resulting like state. Keep
      // the heart state in sync for this viewer as well as the aggregate count.
      ...(data.likedBy === user?.id && typeof data.liked === 'boolean' ? { liked: data.liked } : {}),
    } : item));
    socket.on('social:post-updated', update); socket.on('social:comment-created', update); socket.connect();
    return () => { socket.off('social:post-updated', update); socket.off('social:comment-created', update); socket.disconnect(); };
  }, [token, user?.id, user?.status]);
  useEffect(() => {
    if (!token) { setLive([]); return; }
    // Clear previous account's discovery data, then refresh only while visible/online.
    setLive([]);
    return startVisiblePolling({
      intervalMs: 15_000,
      isAvailable: () => document.visibilityState === 'visible' && navigator.onLine,
      subscribe: notify => {
        document.addEventListener('visibilitychange', notify);
        window.addEventListener('online', notify);
        return () => {
          document.removeEventListener('visibilitychange', notify);
          window.removeEventListener('online', notify);
        };
      },
      load: () => apiGet<any>('/api/live/discover?limit=6&sort=viewerCount', token, { skipCache: true }),
      onValue: result => setLive(unwrap(result)),
    });
  }, [token]);
  // Retry an unsuccessful initial load when connectivity returns. Keep the
  // already displayed feed/scroll position; pagination resumes at its sentinel.
  useEffect(() => {
    const reconnect = () => {
      if (document.hidden || feedBusy.current) return;
      if (!items.length) void fetchFeed(true);
      else if (loadMoreError) setLoadMoreError(false);
    };
    const resumeVisible = () => { if (navigator.onLine && !document.hidden) reconnect(); };
    window.addEventListener('online', reconnect);
    document.addEventListener('visibilitychange', resumeVisible);
    return () => {
      window.removeEventListener('online', reconnect);
      document.removeEventListener('visibilitychange', resumeVisible);
    };
  }, [error, items.length, loadMoreError, fetchFeed]);

  useEffect(() => {
    const element = sentinel.current;
    if (!element || !online || !hasMore || loading || loadingMore || loadMoreError || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && navigator.onLine && !document.hidden) void fetchFeed(false, cursor);
    }, { rootMargin: paginationMargin });
    const updateVisibility = () => {
      observer.disconnect();
      if (!document.hidden && navigator.onLine) observer.observe(element);
    };
    updateVisibility();
    document.addEventListener('visibilitychange', updateVisibility);
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', updateVisibility); };
  }, [cursor, fetchFeed, hasMore, loading, loadingMore, loadMoreError, online, paginationMargin]);

  // Outbox targets only explicit, idempotent desired-state PUT operations. No gifts,
  // purchases, messages or other actions are eligible for automatic replay.
  const syncOffline = useCallback(async (manual = false) => {
    if (!scope || syncLock.current || !navigator.onLine || document.hidden ||
        (!manual && Date.now() < nextSyncAt.current) || !pendingOfflineIntents(scope).length) return;
    if (!matchesOfflineScope(getAccessToken(), scope)) return;
    syncLock.current = true;
    nextSyncAt.current = Date.now() + 15_000;
    setSyncingOffline(true);
    let changed = false;
    try {
      const verified = await revalidateAccount();
      const current = getAccessToken();
      if (offlineScope(current, verified) !== scope) return;
      for (const intent of pendingOfflineIntents(scope)) {
        const access = getAccessToken();
        if (!access || !matchesOfflineScope(access, scope) || !navigator.onLine || document.hidden) break;
        // Latest revision wins; never replay a superseded action from the list.
        if (!pendingOfflineIntents(scope).some(i => i.revision === intent.revision)) continue;
        try {
          const path = offlineIntentPath(intent);
          const response = await apiPut<Record<string, unknown>>(path, { active: intent.active }, access);
          if (!matchesOfflineScope(getAccessToken(), scope)) break;
          const field = intent.action === 'like' ? 'liked' : intent.action === 'save' ? 'saved' : 'reposted';
          if (response?.[field] !== intent.active) break;
          acknowledgeOfflineIntent(scope, intent, true);
          changed = true;
        } catch (reason) {
          if (!matchesOfflineScope(getAccessToken(), scope)) break;
          // A retired/deleted/denied target is terminal. An ambiguous or
          // transient failure stays queued for the next explicit-state retry.
          if (reason instanceof ApiError && [400, 403, 404].includes(reason.statusCode)) {
            acknowledgeOfflineIntent(scope, intent);
            toast.error('Offline action not applied', 'The post or permission is no longer available.');
            changed = true;
          } else break;
        }
      }
    } catch { /* wait for the next online/focus/manual recovery */ }
    finally {
      syncLock.current = false;
      setSyncingOffline(false);
      if (matchesOfflineScope(getAccessToken(), scope)) {
        refreshOfflineState();
        if (changed && navigator.onLine && !document.hidden) void fetchFeed(true);
      }
    }
  }, [scope, getAccessToken, revalidateAccount, refreshOfflineState, fetchFeed, toast]);
  useEffect(() => {
    const run = () => { if (navigator.onLine && !document.hidden) void syncOffline(); };
    run();
    const timer = window.setInterval(run, 15_000);
    window.addEventListener('online', run);
    window.addEventListener('focus', run);
    document.addEventListener('visibilitychange', run);
    return () => { window.clearInterval(timer); window.removeEventListener('online', run); window.removeEventListener('focus', run); document.removeEventListener('visibilitychange', run); };
  }, [syncOffline]);
  const queueOffline = (row: OfflineRow, action: OfflineAction, active: boolean) => {
    if (navigator.onLine || !scope || !matchesOfflineScope(getAccessToken(), scope)) return;
    if (!queueOfflineIntent(scope, row, action, active)) {
      toast.error('Could not queue action', 'Offline storage is unavailable, expired or full.');
      return;
    }
    refreshOfflineState();
  };
  // Delete a post/reel from the â€¢â€¢â€¢ menu (own content only). Removes the item
  // from the local feed immediately after the server confirms.
  const confirmDeletePost = async () => {
    if (blockSuspendedAction()) return;
    if (!token || !deletePostFor || deletePostSending) return;
    const item = deletePostFor;
    const endpoint = isVideoItem(item) ? `/api/reels/${cleanId(item)}` : `/api/feed/${cleanId(item)}`;
    setDeletePostSending(true);
    try {
      await apiDelete(endpoint, token);
      setItems(previous => previous.filter(entry => entry.id !== item.id));
      setStoryRefreshKey(key => key + 1);
      setLive(previous => previous.filter(stream => stream.id !== item.id));
      setDeletePostFor(undefined);
      toast.success(isVideoItem(item) ? 'Reel deleted' : 'Post deleted');
    } catch (reason: any) {
      toast.error('Content not deleted', reason?.message || 'Please try again.');
    } finally {
      setDeletePostSending(false);
    }
  };

  const openPostMore = (item: Item) => setMoreFor(item);
  const requestDelete = (item: Item) => {
    if (blockSuspendedAction()) return; setMoreFor(undefined); setDeletePostFor(item); };

  const hasQueuedAction = (target: Item, action: OfflineAction) => {
    if (!scope || !matchesOfflineScope(getAccessToken(), scope)) return false;
    const pending = pendingOfflineIntents(scope).some(i => i.id === cleanId(target) && i.kind === (isVideoItem(target) ? 'reel' : 'post') && i.action === action);
    if (pending) toast.error('Action is waiting to sync', 'Retry synchronization or clear the pending actions first.');
    return pending;
  };
  const optimistic = async (item: Item, mode: 'like' | 'save') => {
    if (blockSuspendedAction()) return;
    if (!token || item.type === 'live' || hasQueuedAction(item, mode)) return;
    const id = cleanId(item);
    const actionKey = `${mode}:${id}`;
    if (pendingActionsRef.current.has(actionKey)) return;
    pendingActionsRef.current.add(actionKey);
    const key = mode === 'like' ? 'liked' : 'saved';
    const was = Boolean(item[key]);
    const previousLikes = Number(item.likes || 0);
    const apply = (value: boolean, count?: number) => setItems(previous => previous.map(entry => entry.id === item.id ? { ...entry, [key]: value, ...(mode === 'like' ? { likes: Number.isFinite(count) ? Math.max(0, Number(count)) : Math.max(0, Number(entry.likes || 0) + (value ? 1 : -1)) } : {}) } : entry));
    apply(!was);
    const base = actionEndpointFor(item);
    try {
      if (mode === 'like') {
        const result = await apiPost<any>(`${base}/${id}/like`, {}, token);
        signal(user?.id || '', detailPathFor(item), getAuthor(item).id, was ? -1 : 2);
        setItems(previous => previous.map(entry => entry.id === item.id ? { ...entry, liked: typeof result?.liked === 'boolean' ? result.liked : !was, likes: Number.isFinite(Number(result?.likeCount ?? result?.likes)) ? Number(result?.likeCount ?? result?.likes) : Math.max(0, previousLikes + (was ? -1 : 1)) } : entry));
      } else if (isVideoItem(item)) {
        await apiPost(`${base}/${id}/save`, {}, token);
      } else if (was) {
        await apiDelete(`${base}/${id}/save`, token);
      } else {
        await apiPost(`${base}/${id}/save`, {}, token);
      }
    } catch (reason: any) {
      apply(was, previousLikes);
      toast.error('Could not update post', reason?.message);
    } finally {
      pendingActionsRef.current.delete(actionKey);
    }
  };
  const follow = async (item: Item) => {
    if (blockSuspendedAction()) return;
    if (!token) return;
    const creator = getAuthor(item);
    if (!creator.id || !creator.username) {
      toast.error('Follow unavailable', 'This creator does not have a valid profile.');
      return;
    }
    const actionKey = `follow:${creator.id}`;
    if (pendingActionsRef.current.has(actionKey)) return;
    pendingActionsRef.current.add(actionKey);
    const was = Boolean(item.following || item.isFollowing);
    const updateFollowing = (value: boolean) => setItems(previous => previous.map(entry =>
      getAuthor(entry).id === creator.id ? { ...entry, following: value, isFollowing: value } : entry
    ));
    updateFollowing(!was);
    try {
      const result = was ? await apiDelete(`/api/profiles/${encodeURIComponent(creator.username)}/follow`, token) : await apiPost(`/api/profiles/${encodeURIComponent(creator.username)}/follow`, {}, token);
      window.dispatchEvent(new CustomEvent('vanta:follow-updated', { detail: result }));
    } catch (reason: any) {
      updateFollowing(was);
      toast.error('Follow failed', reason?.message);
    } finally {
      pendingActionsRef.current.delete(actionKey);
    }
  };

  const loadGiftData = async () => {
    if (!token) return; setGiftLoading(true); setGiftError('');
    try { const [catalog, wallet] = await Promise.all([apiGet<any>('/api/monetization/gifts', token, { skipCache: true }), apiGet<any>('/api/monetization/wallet', token, { skipCache: true })]); setGifts(normalizeGiftCatalog(unwrap(catalog))); const coinBalance = Number(wallet?.coinBalance); if (!Number.isSafeInteger(coinBalance) || coinBalance < 0) throw new Error('Wallet returned an invalid VANTA balance.'); setBalance(coinBalance); }
    catch (reason: any) { setGifts([]); setGiftError(reason?.message || 'The gift service is unavailable.'); }
    finally { setGiftLoading(false); }
  };
  const openGift = (item: Item) => {
    if (blockSuspendedAction()) return; if (!token) return; setGiftFor(item); setGifts([]); setGiftError(''); void loadGiftData(); };
  const share = async (destination: string, target?: Item) => {
    if (blockSuspendedAction()) return;
    if (!target || !token || shareHandledRef.current) return;
    shareHandledRef.current = true;
    setMoreFor(undefined);
    const id = cleanId(target);
    const isReel = isVideoItem(target);
    const url = `${location.origin}${detailPathFor(target)}`;
    try {
      if (destination === 'NATIVE') {
        await openHomeProfilePostShare(url, typeof target.content === 'string' ? target.content : undefined);
      } else if (destination === 'COPY_LINK') {
        await navigator.clipboard.writeText(url);
        toast.success('Link copied');
      } else if (destination === 'MESSAGE') {
        router.push(`/chat?share=${encodeURIComponent(url)}`);
      } else {
        return;
      }
      signal(user?.id || '', detailPathFor(target), getAuthor(target).id, 2);
      // A tracking failure must not undo a local copy or report it as failed.
      if (!isReel) void apiPost(`/api/feed/${id}/share`, { destination }, token).catch(() => {});
    } catch (reason: any) {
      if (reason?.name !== 'AbortError') toast.error('Share failed', reason?.message);
    }
  };
  const repost = async (target: Item) => {
    if (blockSuspendedAction()) return;
    if (!token || repostLock.current || hasQueuedAction(target, 'repost')) return;
    repostLock.current = true;
    setRepostBusy(true);
    try {
      const result = await apiPost<{ reposted: boolean; reposts: number }>(`/api/${isVideoItem(target) ? 'reels' : 'feed'}/${encodeURIComponent(cleanId(target))}/repost`, {}, token);
      if (typeof result?.reposted !== 'boolean' || !Number.isFinite(result.reposts)) throw new Error('Invalid repost response');
      const patch = { isReposted: result.reposted, reposts: result.reposts };
      setItems(previous => previous.map(entry => cleanId(entry) === cleanId(target) && isVideoItem(entry) === isVideoItem(target) ? { ...entry, ...patch } : entry));
      setRepostFor(undefined);
    } catch (reason: any) { toast.error('Repost failed', reason?.message); }
    finally { repostLock.current = false; setRepostBusy(false); }
  };
  const quote = (target: Item) => {
    if (blockSuspendedAction()) return; setRepostFor(undefined); openQuotePost({ kind: isVideoItem(target) ? 'reel' : 'post', id: cleanId(target), url: `${location.origin}${detailPathFor(target)}`, path: detailPathFor(target) }); };
  const visible = useMemo(() => { const base = items.filter(item => item.type !== 'suggested_creator'); if (tab === 'latest') return [...base].sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()); return base; }, [items, tab]);
  useEffect(() => {
    if (!user?.id || !pageScrollRef.current || tab !== 'forYou') return;
    const entered = new Map<Element, number>();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const node = entry.target as HTMLElement;
        const since = entered.get(node);
        if (entry.isIntersecting && entry.intersectionRatio >= .35 && !document.hidden) {
          if (!since) entered.set(node, performance.now());
        } else if (since !== undefined) {
          entered.delete(node);
          const ms = performance.now() - since;
          if (!document.hidden && ms > 180) signal(user.id, node.dataset.path!, node.dataset.author || '', ms < 750 ? -1 : ms > 6000 ? 1 : 0, ms >= 1200);
        }
      }
    }, { root: pageScrollRef.current, threshold: [0, .35] });
    const reset = () => entered.clear();
    document.addEventListener('visibilitychange', reset);
    pageScrollRef.current.querySelectorAll('[data-vanta-home-feed-card]').forEach(node => observer.observe(node));
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', reset); };
  }, [visible, user?.id, tab]);
  const discovery = online && sectionReady && tab !== 'following' && user?.status !== 'SUSPENDED';
  const seed = feedSeedRef.current;
  const homes = useFeedHomes(discovery ? user?.id : undefined, token || undefined, seed);
  const suggestions = discovery && token && user?.id ? (
    <PeopleSuggestions
      key={`people-suggestions:${user.id}`}
      viewerId={user.id}
      token={token}
      refreshKey={storyRefreshKey}
      onFollowed={id => setItems(previous => previous.map(entry =>
        getAuthor(entry).id === id ? { ...entry, following: true, isFollowing: true } : entry
      ))}
    />
  ) : null;
  const feedCards = insertHomeSuggestions(
    visible.map(item => <div key={item.id} data-path={detailPathFor(item)} data-author={getAuthor(item).id} data-vanta-home-feed-card="" className="vanta-content-reveal flow-root"><div data-vanta-home-feed-paint="" className="[content-visibility:auto] [contain-intrinsic-size:auto_400px]"><FeedPostCard item={item} currentUserId={user?.id} onLike={() => optimistic(item, 'like')} onSave={() => optimistic(item, 'save')} onComment={item => { if (isVideoItem(item)) { if (token) setReelCommentsFor(item); else router.push('/login'); } else router.push(`/post/${encodeURIComponent(cleanId(item))}/reply`); }} onShare={target => { if (!blockSuspendedAction()) setRepostFor(target); }} onGift={openGift} onFollow={follow} onMore={target => { shareHandledRef.current = false; setMoreFor(target); }} compactCaption feedCompactMedia hideFollowButton/></div></div>),
    suggestions,
    seed,
    hasMore,
  );
  const peopleAfter = hasMore ? peoplePosition(seed) : Math.min(visible.length, peoplePosition(seed));
  const slots = listingSlots(visible.length, peopleAfter, seed, hasMore);
  // Insert backwards to retain original feed indices. The people component can
  // render null, but still occupies a React array position when mounted.
  for (let i = Math.min(slots.length, homes.length) - 1; i >= 0; i--) {
    const after = slots[i];
    const index = after + (suggestions && after > peopleAfter ? 1 : 0);
    feedCards.splice(index, 0, <FeedHome key={`home:${homes[i].id}`} listing={homes[i]}/>);
  }


  return <div data-vanta-page="home" data-vanta-home-christmas={showChristmas ? 'on' : undefined} className="relative flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-[var(--background)] text-white">
    <PullToRefresh scrollRef={pageScrollRef} onRefresh={refreshFeed}>
    <div className="w-full min-w-0 px-0 pb-28 pt-1">
      <main className="mx-auto w-full max-w-[670px] min-w-0 px-3 sm:px-2 lg:px-0">
        <div className="mb-5 hidden items-center justify-between "><div><p className="text-xs font-semibold uppercase tracking-[.18em] text-[#666]">Home</p><h1 className="mt-1 text-xl font-semibold text-[#f5f5f5]">What&apos;s happening on VANTA</h1></div><button type="button" onClick={() => void refreshFeed()} aria-label="Refresh feed" className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/[.08] text-[#8a8a8a] transition hover:bg-white/[.05] hover:text-white"><RefreshCw size={16}/></button></div>
        {online && <StoryTray scrollRef={pageScrollRef} onBeforeOpen={rememberStatusReturn} onCreate={() => {
          if (blockSuspendedAction()) return;
          if (navigator.userAgent.includes('VANTAAndroid')) openStatusFilePicker(openStoryModal);
          else openStoryModal();
        }} refreshKey={storyRefreshKey} compact className="mb-2" />}
        {/* Keep upload actions below the sticky tray that owns the system inset. */}
        <PostPublishProgress />
        {online && <LiveStrip streams={live} openStream={stream => router.push(`/live/${cleanId(stream)}`)} openAll={() => router.push('/live')}/>}
        <HomeFeedNavigation tab={tab} onChange={setTab} onOption={option => {
          if (option === 'latest') setTab('latest');
          else if (option === 'vai') router.push('/creator/v-ai');
          else if (option === 'homes') router.push('/homes');
        }} />
        {user?.status === 'SUSPENDED' && <SuspensionFeedNotice />}
        <button type="button" onClick={openPostModal} className="mb-4 hidden w-full items-center gap-3 rounded-lg border border-white/[.08] bg-[#0d0d0f] px-4 py-3 text-left text-sm text-[#666] transition hover:border-white/[.14] hover:bg-[#151517] hover:text-[#b8b8b8] "><Avatar userId={user?.id} name={user?.fullName || user?.username} src={user?.avatar || user?.avatarUrl || (user?.profile as any)?.avatar || (user?.profile as any)?.avatarUrl} alt={user?.username || 'You'} size="md"/><span className="flex-1">Share something with VANTA...</span><span className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[.08] text-[#b8b8b8]"><ImageIcon size={17}/></span></button>
        {!online && <section aria-label="Offline feed" className="mb-4 space-y-3">
          <div className="rounded-lg bg-[var(--surface)] px-3 py-3 text-sm text-[var(--text-secondary)]">
            <p className="flex items-center gap-2 font-semibold"><WifiOff size={16}/> Offline feed</p>
            <p className="mt-1 text-xs">Recent public text previews only. Content may have changed. Likes, saves and reposts sync when you reconnect; media and other actions require a connection.</p>
            {currentOfflineKey && offlineViewKey === currentOfflineKey && offlinePending > 0 && <p className="mt-2 text-xs" role="status">{offlinePending} pending actions (up to 24 hours in this tab)</p>}
            {scope && <button type="button" className="mt-2 text-xs underline" onClick={() => { clearOfflineHome(); refreshOfflineState(); }}>Clear previews and pending actions</button>}
          </div>
          {!previewRows.length && <p className="px-3 text-sm text-[var(--text-secondary)]">No recent offline previews available. Reconnect to refresh your feed.</p>}
          {previewRows.map(row => <article key={row.kind + ':' + row.id} className="border-b border-[var(--border)] px-3 py-3">
            <p className="text-sm font-semibold">@{row.username}</p>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm">{row.text || 'Media available when online'}</p>
            <div className="mt-3 flex gap-5 text-sm">
              <button type="button" aria-pressed={row.liked} onClick={() => queueOffline(row, 'like', !row.liked)} className="flex items-center gap-1"><Heart size={17}/>{row.liked ? 'Liked' : 'Like'}</button>
              <button type="button" aria-pressed={row.saved} onClick={() => queueOffline(row, 'save', !row.saved)} className="flex items-center gap-1"><Bookmark size={17}/>{row.saved ? 'Saved' : 'Save'}</button>
              <button type="button" aria-pressed={row.reposted} onClick={() => queueOffline(row, 'repost', !row.reposted)} className="flex items-center gap-1"><Share2 size={17}/>{row.reposted ? 'Reposted' : 'Repost'}</button>
            </div>
          </article>)}
        </section>}
        {online && currentOfflineKey && offlineViewKey === currentOfflineKey && offlinePending > 0 && <div role="status" className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-[var(--surface)] px-3 py-2 text-xs"><span>{offlinePending} pending offline actions</span><button type="button" disabled={syncingOffline} onClick={() => void syncOffline(true)} className="underline">{syncingOffline ? 'Syncing…' : 'Retry sync'}</button><button type="button" disabled={syncingOffline} onClick={() => { if (!syncLock.current) { clearOfflineHome(); refreshOfflineState(); } }} className="underline">Clear pending</button></div>}
        {online && <>{loading && !items.length ? <FeedSkeleton/> : error && !items.length ? <ErrorState retry={() => fetchFeed(true)}/> : !visible.length && !hasMore ? <EmptyFeed discover={() => router.push('/discover')}/> : <div className="space-y-2">{feedCards}<div ref={sentinel} className="flex justify-center py-6">{loadingMore && <Loader2 className="animate-spin text-[#666]"/>}{loadMoreError && <button type="button" onClick={() => void fetchFeed(false, cursor)} className="rounded-lg px-4 py-2 text-xs text-theme-accent-base hover:bg-white/[.05]">Couldn&apos;t load more posts. Retry</button>}{!hasMore && !loading && !loadMoreError && <span className="text-xs text-[#666]">You&apos;re all caught up.</span>}</div></div>}</>}
      </main>
      </div>
    </PullToRefresh>
    <HomeChristmasSnow scope={showChristmas && !reducedMotion ? christmasScope : null} />
    {reelCommentsFor && token && typeof document !== 'undefined' && createPortal(<CommentPanel key={cleanId(reelCommentsFor)} kind="reel" postId={cleanId(reelCommentsFor)} postAuthor={getAuthor(reelCommentsFor).id ? { ...getAuthor(reelCommentsFor), id: getAuthor(reelCommentsFor).id, username: getAuthor(reelCommentsFor).username || '' } : undefined} initialCount={Number(reelCommentsFor.comments || 0)} token={token} currentUser={user} onClose={() => setReelCommentsFor(undefined)} onCountChange={count => setItems(previous => previous.map(item => item.id === reelCommentsFor.id ? { ...item, comments: count, commentsCount: count } : item))} />, document.body)}
    <AnimatePresence>{giftFor && token && <GiftPickerBoundary onClose={() => setGiftFor(undefined)}><GiftPicker gifts={gifts} balance={balance} recipient={getAuthor(giftFor)} token={token} videoId={isVideoItem(giftFor) ? cleanId(giftFor) : undefined} streamId={giftFor.type === 'live' ? cleanId(giftFor) : undefined} loading={giftLoading} loadError={giftError} onRetry={() => void loadGiftData()} onClose={() => setGiftFor(undefined)} onSent={(remaining, _amount, gift, quantity = 1) => { setBalance(remaining); const sentTo = giftFor; setItems(previous => previous.map(entry => entry.id === sentTo.id ? { ...entry, isGifted: true, tips: Number(entry.tips ?? entry.tipCount ?? entry.giftsReceived ?? entry.gifts ?? 0) + quantity, gifts: Number(entry.gifts ?? 0) + quantity } : entry)); toast.success('Gift sent', `You sent ${gift.name} to ${getAuthor(giftFor).fullName || getAuthor(giftFor).username}`); }}/></GiftPickerBoundary>} {repostFor && <FeedPostRepostSheet isReposted={Boolean(repostFor.isReposted)} busy={repostBusy} close={() => { if (!repostBusy) setRepostFor(undefined); }} repost={() => void repost(repostFor)} quote={() => quote(repostFor)}/>} {moreFor && <FeedPostMoreSheet mediaTarget={['community','live'].includes(moreFor.type) ? undefined : {
      path: detailPathFor(moreFor), creator: getAuthor(moreFor).id,
      dismiss: all => { statusReturn = null; setItems(previous => previous.filter(item => all ? getAuthor(item).id !== getAuthor(moreFor).id : item.id !== moreFor.id)); },
    }} item={moreFor} download={canDownloadPostVideo(moreFor) ? () => void downloadPost(moreFor) : undefined} downloadProgress={downloadingId === moreFor.id ? downloadProgress : null} downloading={Boolean(downloadingId)} share={destination => void share(destination, moreFor)} isOwn={getAuthor(moreFor).id === user?.id} close={() => setMoreFor(undefined)} openProfile={() => { const creator = getAuthor(moreFor); setMoreFor(undefined); router.push(creator.username ? `/profile/${creator.username}` : '/profile'); }} save={() => { void optimistic(moreFor, 'save'); setMoreFor(undefined); }} remove={() => requestDelete(moreFor)} />}{deletePostFor && <DeleteConfirmDialog title={`Delete this ${isVideoItem(deletePostFor) ? 'Reel' : 'Post'}?`} description={`This cannot be undone. The ${isVideoItem(deletePostFor) ? 'Reel' : 'post'} will be removed from VANTA immediately.`} confirmLabel={`Delete ${isVideoItem(deletePostFor) ? 'Reel' : 'post'}`} busy={deletePostSending} onCancel={() => { if (!deletePostSending) setDeletePostFor(undefined); }} onConfirm={() => void confirmDeletePost()} />}</AnimatePresence>
  </div>;
}

function LiveStrip({ streams, openStream, openAll }: { streams: Item[]; openStream: (stream: Item) => void; openAll: () => void }) {
  if (!streams.length) return null;
  return <section className="mb-2" aria-labelledby="live-now-heading"><div className="mb-1 flex items-center justify-between"><h2 id="live-now-heading" className="flex items-center gap-2 text-xs font-semibold tracking-[.16em] text-[#b8b8b8]"><span className="h-2 w-2 rounded-full bg-[#b4232f]"/>LIVE NOW</h2><button type="button" onClick={openAll} className="flex items-center gap-1 text-xs text-[#666] hover:text-white">View all<ChevronRight size={14}/></button></div><div className="flex gap-3 overflow-x-auto pb-1 scrollbar-hide">{streams.slice(0, 5).map(stream => { const creator = getAuthor(stream); const preview = stream.thumbnailUrl || stream.thumbnail || stream.coverUrl || stream.previewUrl; return <button key={stream.id} type="button" onClick={() => openStream(stream)} className="group w-44 shrink-0 text-left"><span className="relative block aspect-video overflow-hidden rounded-lg border border-white/[.08] bg-[#101010]"><LivePreviewImage thumbnail={preview} avatar={creator.avatar} name={creator.username || "Creator"}/><span className="absolute left-2 top-2 rounded bg-[#9f1d2a] px-2 py-1 text-[9px] font-bold tracking-[.12em] text-white">LIVE</span><span className="absolute bottom-2 right-2 flex items-center gap-1 rounded bg-black/70 px-1.5 py-1 text-[9px] text-white"><Eye size={10}/>{formatCount(stream.viewerCount || stream.viewers)}</span></span><span className="mt-2 flex items-center gap-2"><span className="relative grid h-9 w-9 shrink-0 place-items-center"><span aria-hidden="true" className="absolute inset-[-3px] rounded-full border-2 border-[#e43d4b] animate-pulse"/><Avatar userId={creator.id} name={creator.fullName || creator.username} src={creator.avatar} alt={creator.username || 'Creator'} size="sm" className="relative z-10 ring-2 ring-[#e43d4b]"/></span><span className="min-w-0"><b className="block truncate text-xs font-semibold text-[#e8e8e8]">{stream.title || 'Live on VANTA'}</b><small className="flex items-center gap-1.5 truncate text-[10px]"><span className="font-bold tracking-[.1em] text-[#ef5660]">LIVE</span><span className="truncate text-[#666]">{creator.fullName || creator.username}</span></small></span></span></button>; })}</div></section>;
}

function Panel({ title, action, onAction, children }: any) { return <section className="border-b border-white/[.08] pb-4"><div className="mb-2 flex items-center justify-between"><h2 className="text-[11px] font-semibold tracking-[.16em] text-[#8a8a8a]">{title}</h2>{action && <button type="button" onClick={onAction} className="text-[11px] text-[#666] hover:text-white">{action}</button>}</div>{children}</section>; }
function LiveRow({ stream, open }: { stream: Item; open: () => void }) { const creator = getAuthor(stream); return <button type="button" onClick={open} className="flex w-full items-center gap-3 rounded-lg px-1 py-2.5 text-left transition hover:bg-white/[.035]"><span className="relative"><span aria-hidden="true" className="absolute -inset-1 rounded-full border-2 border-[#e43d4b] animate-pulse"/><Avatar userId={creator.id} name={creator.fullName || creator.username} src={creator.avatar} alt={creator.username || 'Creator'} size="md" verified={Boolean(creator.verified && creator.verificationType)} verificationType={creator.verificationType} className="relative z-10 ring-2 ring-[#e43d4b]"/><i className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-[#b4232f] ring-2 ring-[#050505] animate-pulse"/></span><span className="min-w-0"><b className="block truncate text-sm font-medium text-[#d8d8d8]">{creator.fullName || creator.username}</b><small className="flex items-center gap-1 text-[#666]"><span className="font-bold tracking-[.1em] text-[#ef5660]">LIVE</span><span>·</span><Eye size={11}/>{formatCount(stream.viewerCount || stream.viewers)} watching</small></span></button>; }

function SmallEmpty({ text }: { text: string }) { return <p className="px-1 py-4 text-xs leading-5 text-[#666]">{text}</p>; }
function ErrorState({ retry }: { retry: () => void }) { return <ScreenFeedback kind="error" title="Couldn’t load your feed." description="VANTA could not reach the feed service." actionLabel="Try again" onAction={retry} />; }
function EmptyFeed({ discover }: { discover: () => void }) { return <ScreenFeedback kind="empty" icon={<Sparkles size={24}/>} title="Nothing here yet." description="Discover creators and communities to start building your VANTA feed." actionLabel="Discover" onAction={discover} />; }
