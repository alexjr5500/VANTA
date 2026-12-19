'use client';

import { DiscoverFestiveBrand } from '@/components/celebrations/SeasonalBrand';
import CelebrationStrip from '@/components/celebrations/CelebrationStrip';
import ScreenFeedback from '@/components/ui/ScreenFeedback';

import BookmarkIcon from '@/components/ui/BookmarkIcon';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { readDefaultSection } from '@/lib/defaultSection';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight, Bookmark, Check, ChevronRight, CircleAlert, Compass, Eye,
  Flame, Hash, Heart, Loader2, Menu, MessageCircle, Play, Radio, RefreshCw, Search,
  Share2, Users, X,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { apiDelete, apiGet, apiPost } from '@/lib/apiClient';
import Avatar from '@/components/ui/Avatar';
import VerificationBadge from '@/components/ui/VerificationBadge';
import CommentPanel from '@/components/social/CommentPanel';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/lib/utils';
import { openAppMenu } from '@/lib/openAppMenu';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import PullToRefresh from '@/components/ui/PullToRefresh';
import PropertyCard from '@/components/homes/PropertyCard';
import { fetchHomes } from '@/lib/services';

type Item = Record<string, any>;
type Category = 'forYou' | 'trending' | 'homes' | 'creators' | 'reels' | 'live' | 'communities';
type SearchFilter = 'all' | 'people' | 'posts' | 'reels' | 'live' | 'communities' | 'topics';

const CATEGORIES: Array<[Category, string]> = [
  ['forYou', 'For You'], ['trending', 'Trending'], ['homes', 'VANTA Homes'],
  ['creators', 'Creators'], ['reels', 'Reels'], ['live', 'Live'], ['communities', 'Communities'],
];
const SEARCH_FILTERS: Array<[SearchFilter, string]> = [
  ['all', 'All'], ['people', 'People'], ['posts', 'Posts'], ['reels', 'Reels'],
  ['live', 'Live'], ['communities', 'Communities'], ['topics', 'Topics'],
];
const unwrap = (data: any): Item[] => Array.isArray(data) ? data : data?.items || data?.data || data?.results || data?.profiles || data?.streams || data?.videos || data?.communities || [];
const creatorOf = (item: Item) => item.author || item.creator || item.user || item.host || item.owner || {};
const cleanId = (item: Item) => String(item.id || '').replace(/^(video-|live-|community-|creator-)/, '');
const mediaOf = (item: Item) => resolveMediaUrl(item.thumbnail || item.thumbnailUrl || item.coverUrl || item.image || item.media || item.mediaUrl || item.bannerUrl || item.previewUrl);
const thumbnailOf = (item: Item) => resolveMediaUrl(item.thumbnailUrl || item.thumbnail || item.posterUrl || item.previewImageUrl || item.coverUrl || item.image || item.attachments?.[0]?.thumbnailUrl || '');
const videoSourceOf = (item: Item) => resolveMediaUrl(item.videoUrl || item.playbackUrl || item.video?.url || item.video?.playbackUrl || (['video', 'reel'].includes(String(item.type || item.kind || '').toLowerCase()) ? item.mediaUrl || item.media || item.url : ''));
const isVideoSource = (src: string) => /\.(mp4|webm|mov|m4v|ogg)(\?|$)/i.test(src) || /^video\//i.test(src);
const count = (value: any) => { const number = Number(value) || 0; return number >= 1e6 ? `${(number / 1e6).toFixed(1)}M` : number >= 1e3 ? `${(number / 1e3).toFixed(1)}K` : String(number); };
const isUntitledReel = (value: any) => /^untitled reel$/i.test(String(value || '').trim());
const reelDisplayTitle = (item: Item) => {
  const candidates = [item.caption, item.title, item.description, item.content, creatorOf(item).caption];
  const title = candidates.find(value => typeof value === 'string' && value.trim() && !isUntitledReel(value));
  return String(title || 'Reel').trim();
};
const isChannelCommunity = (item: Item) => String(item.kind || item.type || '').toLowerCase() === 'channel';
const communityDisplayName = (item: Item) => {
  const name = String(item.name || '').trim();
  return isChannelCommunity(item) && name.toLowerCase() === 'home' ? 'Community Updates' : name || (isChannelCommunity(item) ? 'Community Updates' : 'Community');
};
const engagement = (item: Item) => Number(item.views || item.viewCount || 0) + Number(item.likes || item._count?.likes || 0) + Number(item.comments || item._count?.comments || 0);
const profileFollowers = (profile: Item) => Number(profile.followersCount ?? profile._count?.followers ?? 0);
const isVideo = (item: Item) => item.type === 'video' || item.type === 'reel' || Boolean(item.videoUrl || item.playbackUrl || item.duration);
const categoryName = (value: any) => typeof value === 'string' ? value : value?.name || '';
const scrollPageTop = (el: HTMLDivElement | null) => el?.scrollTo?.({ top: 0, behavior: 'smooth' });

export default function DiscoverPage() {
  const { token, user } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const sentinel = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const pageScrollRef = useRef<HTMLDivElement>(null);
  const pendingActionsRef = useRef(new Set<string>());
  const [category, setCategory] = useState<Category>('forYou');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [searchFilter, setSearchFilter] = useState<SearchFilter>('all');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<Record<string, Item[]>>({});
  const [posts, setPosts] = useState<Item[]>([]);
  const [trending, setTrending] = useState<Item[]>([]);
  const [creators, setCreators] = useState<Item[]>([]);
  const [reels, setReels] = useState<Item[]>([]);
  const [live, setLive] = useState<Item[]>([]);
  const [communities, setCommunities] = useState<Item[]>([]);
  const [homeListings, setHomeListings] = useState<Item[]>([]);
  const [homesLoading, setHomesLoading] = useState(false);
  const [homesError, setHomesError] = useState('');
  const [homesRetryCount, setHomesRetryCount] = useState(0);
  const [cursor, setCursor] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [error, setError] = useState('');
  const [commentsFor, setCommentsFor] = useState<Item>();
  const [shareFor, setShareFor] = useState<Item>();
  const [headerCollapsed, setHeaderCollapsed] = useState(false);

  const loadDiscover = useCallback(async (append = false, nextCursor?: string, background = false) => {
    if (!token) return;
    // Background refreshes (pull-to-refresh) skip the page-level loading and
    // error states so the current layout and scroll position stay intact.
    if (!background) {
      append ? setLoadingMore(true) : setLoading(true);
      if (append) setLoadMoreError(false);
      else { setError(''); setLoadMoreError(false); }
    }
    const exploreQuery = new URLSearchParams({ limit: '12' });
    if (nextCursor) exploreQuery.set('cursor', nextCursor);
    try {
      if (append) {
        const data = await apiGet<any>(`/api/feed/explore?${exploreQuery}`, token, { skipCache: true });
        const next = unwrap(data);
        setPosts(current => [...current, ...next.filter(item => !current.some(existing => existing.id === item.id))]);
        setCursor(data?.nextCursor);
        return;
      }
      const results = await Promise.allSettled([
        apiGet<any>(`/api/feed/explore?${exploreQuery}`, token, { skipCache: true }),
        apiGet<any>('/api/feed/trending?limit=10', token, { skipCache: true }),
        apiGet<any>('/api/profiles/discover?limit=14', token, { skipCache: true }),
        apiGet<any>('/api/reels?limit=12', token, { skipCache: true }),
        apiGet<any>('/api/live/discover?limit=8&sort=viewerCount', token, { skipCache: true }),
        apiGet<any>('/api/communities/discover?limit=12', token, { skipCache: true }),
      ]);
      const fulfilled = results.filter(result => result.status === 'fulfilled').length;
      if (!fulfilled) throw new Error('Discover services are unavailable');
      const value = (index: number) => results[index].status === 'fulfilled' ? (results[index] as PromiseFulfilledResult<any>).value : {};
      // A partial failure must not silently erase previously loaded sections.
      if (results[0].status === 'fulfilled') { setPosts(unwrap(value(0))); setCursor(value(0)?.nextCursor); }
      if (results[1].status === 'fulfilled') setTrending(unwrap(value(1)));
      if (results[2].status === 'fulfilled') setCreators(unwrap(value(2)));
      if (results[3].status === 'fulfilled') setReels(unwrap(value(3)));
      if (results[4].status === 'fulfilled') setLive(unwrap(value(4)));
      if (results[5].status === 'fulfilled') setCommunities(unwrap(value(5)));
    } catch (reason) {
      // A pull-to-refresh failure surfaces through the gesture (retry hint)
      // instead of replacing the page with an error state.
      if (background) throw reason;
      if (append) setLoadMoreError(true);
      else setError("Couldn't load Discover.");
    } finally {
      if (!background) { setLoading(false); setLoadingMore(false); }
    }
  }, [token]);

  // Pull-to-refresh: re-request every discovery source with the cache bypassed
  // while keeping the current layout, data, and scroll position on screen.
  const refreshDiscover = useCallback(
    () => loadDiscover(false, undefined, true),
    [loadDiscover]
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initialQuery = params.get('q');
    if (initialQuery) setQuery(initialQuery);
    else if (params.get('category') === 'communities') setCategory('communities');
    else setCategory(readDefaultSection('explore'));
  }, []);

  useEffect(() => { void loadDiscover(); }, [loadDiscover]);
  useEffect(() => {
    if (!token) return;
    let current = true;
    const refreshLive = async () => {
      try {
        const result = await apiGet<any>('/api/live/discover?limit=12&sort=viewerCount', token, { skipCache: true });
        if (current) setLive(unwrap(result));
      } catch { /* retain the last confirmed live list while offline */ }
    };
    const interval = window.setInterval(() => { void refreshLive(); }, 15_000);
    return () => { current = false; window.clearInterval(interval); };
  }, [token]);
  useEffect(() => {
    const scroller = pageScrollRef.current;
    if (!scroller) return;
    let frame = 0;
    const handleScroll = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setHeaderCollapsed(scroller.scrollTop > 64));
    };
    scroller.addEventListener('scroll', handleScroll, { passive: true });
    return () => { scroller.removeEventListener('scroll', handleScroll); if (frame) cancelAnimationFrame(frame); };
  }, []);
  useEffect(() => {
    if (category !== 'homes') return;
    let current = true;
    setHomesLoading(true);
    setHomesError('');
    fetchHomes({ limit: 12, sort: 'newest' })
      .then((result) => { if (current) setHomeListings(Array.isArray(result?.data) ? result.data : []); })
      .catch((reason: any) => { if (current) setHomesError(reason?.message || 'We could not load available properties. Please try again.'); })
      .finally(() => { if (current) setHomesLoading(false); });
    return () => { current = false; };
  }, [category, token, homesRetryCount]);
  useEffect(() => { const timer = setTimeout(() => setDebouncedQuery(query.trim()), 350); return () => clearTimeout(timer); }, [query]);
  useEffect(() => {
    if (!debouncedQuery || !token) { setSearchResults({}); setSearching(false); return; }
    let current = true; setSearching(true);
    apiGet<any>(`/api/search?q=${encodeURIComponent(debouncedQuery)}&limit=8`, token, { skipCache: true })
      .then(data => { if (!current) return; setSearchResults({ people: unwrap(data?.users || data?.people), posts: unwrap(data?.posts), reels: unwrap(data?.videos || data?.reels), live: unwrap(data?.streams || data?.live), communities: unwrap(data?.communities), topics: unwrap(data?.hashtags || data?.topics) }); })
      .catch(() => { if (current) setSearchResults({}); })
      .finally(() => { if (current) setSearching(false); });
    return () => { current = false; };
  }, [debouncedQuery, token]);
  useEffect(() => {
    const element = sentinel.current;
    if (!element || !cursor || debouncedQuery || category !== 'forYou') return;
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting && !loading && !loadingMore && !loadMoreError) void loadDiscover(true, cursor); }, { rootMargin: '500px' });
    observer.observe(element); return () => observer.disconnect();
  }, [category, cursor, debouncedQuery, loadDiscover, loading, loadingMore, loadMoreError]);

  const featured = useMemo(() => live[0] || reels[0] || trending.find(mediaOf) || posts.find(mediaOf) || creators[0], [creators, live, posts, reels, trending]);
  const topics = useMemo(() => {
    const candidates = [...communities.map(item => categoryName(item.category)), ...live.map(item => categoryName(item.category)), ...posts.flatMap(item => Array.isArray(item.hashtags) ? item.hashtags : [])]
      .filter((topic): topic is string => Boolean(topic)).map(topic => topic.replace(/^#/, ''));
    return [...new Set(candidates)].slice(0, 10);
  }, [communities, live, posts]);
  const rising = useMemo(() => [...creators].sort((a, b) => new Date(b.lastActive || b.createdAt || 0).getTime() - new Date(a.lastActive || a.createdAt || 0).getTime()).slice(0, 6), [creators]);
  const hasForYouContent = Boolean(featured || trending.length || creators.length || reels.length || live.length || communities.length || posts.length);

  const follow = async (profile: Item) => {
    if (!token || !profile.id || !profile.username) return;
    const actionKey = `follow:${profile.id}`;
    if (pendingActionsRef.current.has(actionKey)) return;
    pendingActionsRef.current.add(actionKey);
    const was = Boolean(profile.following || profile.isFollowing);
    const update = (value: boolean) => (rows: Item[]) => rows.map(item => {
      if (item.id !== profile.id) return item;
      const current = Boolean(item.following || item.isFollowing);
      return { ...item, following: value, isFollowing: value,
        _count: { ...item._count, followers: Math.max(0, profileFollowers(item) + (current === value ? 0 : value ? 1 : -1)) } };
    });
    setCreators(update(!was));
    setSearchResults(current => ({ ...current, people: update(!was)(current.people || []) }));
    try {
      const endpoint = `/api/profiles/${encodeURIComponent(profile.username)}/follow`;
      if (was) await apiDelete(endpoint, token);
      else await apiPost(endpoint, {}, token);
    } catch (reason: any) {
      setCreators(update(was));
      setSearchResults(current => ({ ...current, people: update(was)(current.people || []) }));
      toast.error('Follow update failed', reason?.message);
    } finally {
      pendingActionsRef.current.delete(actionKey);
    }
  };
  const joinCommunity = async (community: Item) => {
    if (!token || community.isPrivate) return;
    const was = Boolean(community.joined || community.isMember);
    const update = (value: boolean) => setCommunities(rows => rows.map(item => item.id === community.id ? { ...item, joined: value, isMember: value, _count: { ...item._count, members: Math.max(0, Number(item._count?.members || 0) + (value ? 1 : -1)) } } : item));
    update(!was);
    try {
      if (community.kind === 'channel') {
        await apiPost(`/api/channels/${community.id}/${was ? 'leave' : 'join'}`, {}, token);
      } else if (was) {
        await apiDelete(`/api/groups/${community.id}/members/${encodeURIComponent(user?.id || '')}`, token);
      } else {
        await apiPost(`/api/groups/${community.id}/join`, {}, token);
      }
    }
    catch (reason: any) { update(was); toast.error('Community update failed', reason?.message); }
  };
  const mutatePost = async (post: Item, mode: 'like' | 'save') => {
    if (!token || !post.id) return;
    const actionKey = `${mode}:${cleanId(post)}`;
    if (pendingActionsRef.current.has(actionKey)) return;
    pendingActionsRef.current.add(actionKey);
    const key = mode === 'like' ? 'liked' : 'saved';
    const was = Boolean(post[key]);
    const originalLikes = Number(post.likes ?? post._count?.likes ?? 0);
    const apply = (value: boolean, serverCount?: number) => (rows: Item[]) => rows.map(item => {
      if (item.id !== post.id) return item;
      const current = Boolean(item[key]);
      const likes = serverCount ?? Math.max(0, Number(item.likes ?? item._count?.likes ?? 0) + (current === value ? 0 : value ? 1 : -1));
      return { ...item, [key]: value, ...(mode === 'like' ? { likes } : {}) };
    });
    const update = (value: boolean, serverCount?: number) => {
      setPosts(apply(value, serverCount));
      setTrending(apply(value, serverCount));
      setSearchResults(current => ({ ...current, posts: apply(value, serverCount)(current.posts || []) }));
    };
    update(!was);
    try {
      const endpoint = `/api/feed/${cleanId(post)}`;
      if (mode === 'like') {
        const result = await apiPost<any>(`${endpoint}/like`, {}, token);
        const serverLikes = result?.likeCount ?? result?.likes;
        update(typeof result?.liked === 'boolean' ? result.liked : !was,
          serverLikes != null && Number.isFinite(Number(serverLikes)) ? Math.max(0, Number(serverLikes)) : undefined);
      } else if (was) {
        await apiDelete(`${endpoint}/save`, token);
      } else {
        await apiPost(`${endpoint}/save`, {}, token);
      }
    } catch (reason: any) {
      update(was, mode === 'like' ? originalLikes : undefined);
      toast.error('Could not update post', reason?.message);
    } finally {
      pendingActionsRef.current.delete(actionKey);
    }
  };
  const share = async (destination: string) => {
    if (!shareFor || !token) return;
    const url = `${location.origin}/post/${cleanId(shareFor)}`;
    try {
      if (destination === 'NATIVE') {
        if (!navigator.share) {
          toast.error('Device sharing is unavailable', 'Use Copy link instead.');
          return;
        }
        await navigator.share({ title: 'VANTA', text: shareFor.content, url });
      } else if (destination === 'COPY_LINK') {
        await navigator.clipboard.writeText(url);
      } else if (destination === 'MESSAGE') {
        router.push(`/chat?share=${encodeURIComponent(url)}`);
      } else {
        return;
      }
      await apiPost(`/api/feed/${cleanId(shareFor)}/share`, { destination }, token);
      if (destination === 'COPY_LINK') toast.success('Link copied');
      else if (destination === 'NATIVE') toast.success('Shared successfully');
      setShareFor(undefined);
    } catch (reason: any) {
      if (reason?.name !== 'AbortError') toast.error('Share failed', reason?.message);
    }
  };
  const selectTopic = (topic: string) => { setQuery(topic); setSearchFilter('all'); searchRef.current?.focus(); scrollPageTop(pageScrollRef.current); };

  return <div data-vanta-page="discover" className="relative flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-[var(--background)] text-[var(--text-primary)]">
    <header className="relative z-30 flex h-12 shrink-0 items-center justify-between bg-[var(--header-surface)] px-3">
      <button type="button" onClick={openAppMenu} aria-label="Open menu" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-theme-accent-bright transition hover:bg-theme-accent-base/10 hover:text-theme-accent-light"><Menu size={19}/></button>
      <DiscoverFestiveBrand />
    </header>
    <PullToRefresh scrollRef={pageScrollRef} onRefresh={refreshDiscover}>
    <div className="w-full min-w-0 max-w-none space-y-4 px-0 pb-28 pt-1">
      <main className="mx-auto w-full max-w-[900px] min-w-0 px-3 sm:px-5 lg:px-6">
        <div className={cn('sticky top-0 z-30 -mx-3 px-3 py-1 transition-all duration-300', headerCollapsed ? 'flex items-center gap-2 bg-[var(--header-surface)]' : 'space-y-2 bg-[var(--background)]')}>
          <section className={cn('flex items-center justify-between gap-3 transition-all duration-300', headerCollapsed ? 'mb-0 min-w-0' : 'mb-2')} aria-label="Discover"><div className="min-w-0 flex-1"><h1 className={cn('font-semibold tracking-tight text-theme-accent-bright transition-all duration-300', headerCollapsed ? 'truncate text-xs' : 'text-base sm:text-lg')}>Explore the world of VANTA</h1>{!headerCollapsed && <p className="mt-0.5 text-[11px] text-[var(--text-secondary)] sm:text-xs">Discover creators, trending content, communities and more.</p>}</div>{!headerCollapsed && <button type="button" onClick={() => void loadDiscover()} aria-label="Refresh Discover" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-theme-accent-bright transition hover:bg-white/[.05] hover:text-white"><RefreshCw size={16}/></button>}</section>
          <section className={cn('relative z-20 transition-all duration-300', headerCollapsed ? 'mb-0 min-w-0 flex-1' : 'mb-3')} aria-label="Search VANTA"><div className={cn('group flex items-center gap-3 rounded-lg border border-white/[.08] bg-[var(--surface)] transition focus-within:border-white/[.16] focus-within:bg-[var(--surface-active)]', headerCollapsed ? 'min-h-9 gap-2 rounded-lg px-2' : 'min-h-11 px-3.5')}><Search size={18} className="shrink-0 text-theme-accent-bright"/><input ref={searchRef} value={query} onChange={event => setQuery(event.target.value)} placeholder="Search VANTA..." aria-label="Search people, posts, reels, live streams, communities, and topics" className={cn('min-w-0 flex-1 bg-transparent text-white outline-none placeholder:text-[var(--text-muted)]', headerCollapsed ? 'h-9 text-xs' : 'h-11 text-base')}/>{searching && <Loader2 size={17} className="animate-spin text-[var(--text-secondary)]"/>}{query && <button type="button" onClick={() => setQuery('')} aria-label="Clear search" className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-white/[.06] hover:text-white"><X size={17}/></button>}</div>
            <AnimatePresence>{debouncedQuery && <motion.div initial={{ opacity: 0, y: -5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -5 }} className="absolute left-0 right-0 top-full mt-2 overflow-hidden rounded-lg border border-white/[.1] bg-[var(--surface)] shadow-2xl"><div className="flex overflow-x-auto border-b border-white/[.08] px-2 scrollbar-hide" role="tablist" aria-label="Search result filters">{SEARCH_FILTERS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={searchFilter === id} onClick={() => setSearchFilter(id)} className={cn('relative min-h-11 shrink-0 px-3 text-xs', searchFilter === id ? 'text-theme-accent-bright after:absolute after:inset-x-3 after:bottom-0 after:h-px after:bg-theme-accent-bright' : 'text-[var(--text-secondary)] hover:text-theme-accent-bright')}>{label}</button>)}</div><SearchResults query={debouncedQuery} filter={searchFilter} results={searchResults} searching={searching} open={(item: Item) => openSearchResult(item, router)} follow={follow} onTopic={selectTopic}/></motion.div>}</AnimatePresence>
          </section>
        </div>
        {!debouncedQuery && <nav className="mb-3 flex gap-1 overflow-x-auto scrollbar-hide" aria-label="Discover categories">{CATEGORIES.map(([id, label]) => <button key={id} type="button" onClick={() => { setCategory(id); scrollPageTop(pageScrollRef.current); }} aria-current={category === id ? 'page' : undefined} className={cn('min-h-9 shrink-0 rounded-full px-3 text-xs font-medium transition', category === id ? 'bg-theme-accent-base text-theme-accent-tint-deep hover:bg-theme-accent-bright' : 'bg-[var(--surface)] text-[var(--text-secondary)] hover:text-theme-accent-bright')}>{label}</button>)}</nav>}

        {!query.trim() && category === 'forYou' && <CelebrationStrip />}
        {loading ? <DiscoverSkeleton/> : error ? <ErrorState retry={() => void loadDiscover()}/> : !debouncedQuery && <div className="space-y-5">
          {category === 'forYou' && <>
            {!hasForYouContent ? <EmptyState icon={Compass} title="Nothing to explore yet." actionLabel="Refresh Discover" onAction={() => void loadDiscover()}/> : <>
              <Featured item={featured} open={() => openItem(featured, router)} hideEmpty/>
              <TrendingSection items={trending} open={(item: Item) => openItem(item, router)} setCategory={setCategory} hideEmpty/>
              <CreatorSection title="POPULAR CREATORS" subtitle="Creators people are connecting with now" profiles={[...creators].sort((a, b) => profileFollowers(b) - profileFollowers(a)).slice(0, 8)} follow={follow} open={(profile: Item) => router.push(`/profile/${profile.username}`)} hideEmpty/>
              <ReelSection items={reels} open={(item: Item) => openItem({ ...item, type: 'video' }, router)} setCategory={setCategory} hideEmpty/>
              <LiveSection items={live} open={(item: Item) => openItem({ ...item, type: 'live' }, router)} setCategory={setCategory} hideEmpty/>
              <CommunitySection items={communities} join={joinCommunity} open={(item: Item) => router.push(`/communities/${item.id}`)} setCategory={setCategory} hideEmpty/>
              <PostSection title="POPULAR POSTS" items={posts.slice(0, 6)} mutate={mutatePost} comment={setCommentsFor} share={setShareFor} openProfile={(name: string) => router.push(`/profile/${name}`)} hideEmpty/>
            </>}
          </>}
          {category === 'trending' && <><TrendingSection items={trending} open={(item: Item) => openItem(item, router)}/><PostSection title="TRENDING POSTS" items={trending.filter(item => item.type === 'post' || Boolean(item.content))} mutate={mutatePost} comment={setCommentsFor} share={setShareFor} openProfile={(name: string) => router.push(`/profile/${name}`)}/></>}
          {category === 'creators' && <><CreatorSection title="POPULAR CREATORS" subtitle="Established voices across VANTA" profiles={[...creators].sort((a, b) => profileFollowers(b) - profileFollowers(a))} follow={follow} open={(profile: Item) => router.push(`/profile/${profile.username}`)}/><CreatorSection title="RISING CREATORS" subtitle="Recently active creators building momentum" profiles={rising} follow={follow} open={(profile: Item) => router.push(`/profile/${profile.username}`)}/></>}
          {category === 'reels' && <ReelSection items={reels} open={(item: Item) => openItem({ ...item, type: 'video' }, router)}/>} 
          {category === 'live' && <LiveSection items={live} open={(item: Item) => openItem({ ...item, type: 'live' }, router)} setCategory={setCategory}/>} 
          {category === 'homes' && <section className="space-y-5" aria-label="Available VANTA Homes properties">
            <div className="relative overflow-hidden rounded-xl border border-theme-accent-base/25 bg-[var(--surface)] p-4 sm:p-5">
              <div className="relative z-10 max-w-xl"><span className="text-[10px] font-bold uppercase tracking-[.24em] text-theme-accent-soft">VANTA Homes</span><h2 className="mt-2 text-2xl font-bold tracking-tight text-white sm:text-3xl">Find a place that feels like yours.</h2><p className="mt-2 max-w-lg text-sm leading-relaxed text-white/65">Explore available homes and rentals shared by property owners on VANTA.</p><button type="button" onClick={() => router.push('/homes')} className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg bg-theme-accent-base px-4 py-2 text-sm font-semibold text-theme-accent-tint-deep transition hover:bg-theme-accent-soft">Browse all homes <ArrowRight size={16}/></button></div>

            </div>
            <div className="flex items-end justify-between gap-3"><div><h3 className="text-base font-semibold text-white">Available properties</h3><p className="mt-1 text-xs text-white/45">Latest listings from landlords and property owners</p></div><button type="button" onClick={() => router.push('/homes')} className="shrink-0 text-xs font-semibold text-theme-accent-soft hover:text-white">Filters &amp; search</button></div>
            {homesLoading ? <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{[0,1,2,3].map((n) => <div key={n} className="animate-pulse overflow-hidden rounded-2xl border border-white/[.08] bg-white/[.025]"><div className="aspect-[4/3] bg-white/[.06]"/><div className="space-y-3 p-4"><div className="h-4 w-2/3 rounded bg-white/[.07]"/><div className="h-3 w-1/2 rounded bg-white/[.05]"/></div></div>)}</div> : homesError ? <div role="alert" className="rounded-2xl border border-white/[.08] bg-white/[.025] p-6 text-center"><p className="text-sm text-white/70">{homesError}</p><button type="button" onClick={() => setHomesRetryCount((count) => count + 1)} className="mt-3 min-h-11 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)]">Try again</button></div> : homeListings.length ? <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{homeListings.map((listing) => <PropertyCard key={listing.id} listing={listing}/>)}</div> : <EmptyState icon={Compass} title="No homes available right now." actionLabel="Explore VANTA Homes" onAction={() => router.push('/homes')}/>}
          </section>}
          {category === 'communities' && <CommunitySection items={communities} join={joinCommunity} open={(item: Item) => router.push(`/communities/${item.id}`)} setCategory={setCategory}/>} 
          {category === 'forYou' && <div ref={sentinel} className="flex min-h-10 items-center justify-center">{loadingMore && <Loader2 className="animate-spin text-[var(--text-muted)]"/>}{loadMoreError && <button type="button" onClick={() => void loadDiscover(true, cursor)} className="rounded-lg px-4 py-2 text-xs text-theme-accent-base hover:bg-white/[.05]">Couldn&apos;t load more. Retry</button>}</div>}
        </div>}
      </main>
      </div>
    </PullToRefresh>
    <AnimatePresence>{commentsFor && token && <CommentPanel postId={cleanId(commentsFor)} postAuthor={creatorOf(commentsFor)} initialCount={Number(commentsFor.comments || commentsFor._count?.comments || 0)} token={token} currentUser={user} onClose={() => setCommentsFor(undefined)} onCountChange={value => setPosts(rows => rows.map(item => item.id === commentsFor.id ? { ...item, comments: value } : item))}/>} {shareFor && <ShareSheet close={() => setShareFor(undefined)} share={share}/>}</AnimatePresence>
  </div>;
}

function openItem(item: Item | undefined, router: ReturnType<typeof useRouter>) { if (!item) return; const creator = creatorOf(item); if (item.type === 'live' || item.viewerCount !== undefined || item.status === 'LIVE') router.push(`/live/${cleanId(item)}`); else if (isVideo(item)) router.push(`/reels?reel=${cleanId(item)}`); else if (item.content || item.mediaUrl) router.push(`/post/${cleanId(item)}`); else if (creator.username || item.username) router.push(`/profile/${creator.username || item.username}`); }
function openSearchResult(item: Item, router: ReturnType<typeof useRouter>) { if (item.__kind === 'community') router.push(`/communities/${item.id}`); else if (item.__kind === 'live') router.push(`/live/${cleanId(item)}`); else if (item.__kind === 'reel') router.push(`/reels?reel=${cleanId(item)}`); else if (item.__kind === 'post') router.push(`/post/${cleanId(item)}`); else router.push(`/profile/${item.username || creatorOf(item).username}`); }

function SearchResults({ query, filter, results, searching, open, follow, onTopic }: any) {
  const groups = [['people', 'People'], ['posts', 'Posts'], ['reels', 'Reels'], ['live', 'Live'], ['communities', 'Communities'], ['topics', 'Topics']] as const;
  const visible = groups.filter(([id]) => filter === 'all' || filter === id).map(([id, label]) => ({ id, label, rows: (results[id] || []).map((item: Item) => ({ ...item, __kind: id === 'people' ? 'person' : id === 'posts' ? 'post' : id === 'reels' ? 'reel' : id })) })).filter(group => group.rows.length);
  if (searching) return <div className="space-y-3 p-4">{[1,2,3].map(item => <div key={item} className="h-12 animate-pulse rounded-lg bg-white/[.045]"/>)}</div>;
  if (!visible.length) return <div role="status" className="px-5 py-10 text-center"><Search className="mx-auto text-[var(--text-muted)]"/><p className="mt-3 text-sm font-medium">No results for &quot;{query}&quot;</p><p className="mt-1 text-xs text-[var(--text-muted)]">Try another name, topic, or keyword.</p></div>;
  return <div className="max-h-[60vh] overflow-y-auto p-2">{visible.map(group => <section key={group.id}><h2 className="px-2 pb-1 pt-3 text-[10px] font-semibold tracking-[.18em] text-[var(--text-muted)]">{group.label.toUpperCase()}</h2>{group.rows.slice(0, filter === 'all' ? 4 : 12).map((item: Item, index: number) => <SearchRow key={`${group.id}-${item.id || item.name || item.tag || index}`} item={item} open={() => group.id === 'topics' ? onTopic?.(item.name || item.tag || item.value || item.title || '') : open(item)} follow={group.id === 'people' ? () => follow(item) : undefined}/>)}</section>)}</div>;
}
function SearchRow({ item, open, follow }: any) { const person = item.__kind === 'person' ? item : creatorOf(item); const image = item.__kind === 'person' ? item.avatar : mediaOf(item) || person.avatar; const topic = item.__kind === 'topics'; const topicName = String(item.name || item.tag || item.value || item.title || '').replace(/^#/, ''); return <div className="flex items-center gap-3 rounded-lg px-2 py-2 transition hover:bg-white/[.04]"><button type="button" onClick={open} className="flex min-w-0 flex-1 items-center gap-3 text-left">{item.__kind === 'person' ? <Avatar src={image} alt={item.username || 'Person'} size="md"/> : <span className="flex h-11 w-14 shrink-0 items-center justify-center overflow-hidden rounded-md bg-[var(--surface-active)]">{topic ? <Hash size={17}/> : image ? <img src={resolveMediaUrl(image)} alt="" className="h-full w-full object-cover"/> : item.__kind === 'live' ? <Radio size={17}/> : item.__kind === 'community' ? <Users size={17}/> : <Compass size={17}/>}</span>}<span className="min-w-0"><b className="block truncate text-sm font-medium text-[#e8e8e8]">{topic ? `#${topicName}` : item.fullName || item.name || item.title || item.content || person.fullName || person.username || 'VANTA content'}</b><small className="block truncate text-[var(--text-muted)]">{topic ? 'Explore topic' : item.username ? `@${item.username}` : categoryName(item.category) || (person.username ? `@${person.username}` : item.__kind)}</small></span></button>{follow && <FollowButton active={Boolean(item.following || item.isFollowing)} onClick={follow}/>}</div>; }

function Featured({ item, open, hideEmpty }: { item?: Item; open: () => void; hideEmpty?: boolean }) {
  if (!item) return hideEmpty ? null : <EmptyState title="Nothing featured yet." actionLabel="Refresh Discover" onAction={() => location.reload()}/>;
  const creator = creatorOf(item);
  const image = mediaOf(item) || creator.avatar || item.avatar;
  const video = videoSourceOf(item);
  const rawTitle = item.title || item.content || item.fullName || creator.fullName || creator.username || categoryName(item.category) || '';
  const title = /^untitled/i.test(rawTitle) ? 'Reel' : rawTitle;
  const description = item.description || item.bio || (creator.username ? '@' + creator.username : '');
  if (!title) return hideEmpty ? null : <EmptyState title="Nothing featured yet." actionLabel="Refresh Discover" onAction={() => location.reload()}/>;

  return (
    <motion.section initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} aria-labelledby="featured-heading">
      <button type="button" onClick={open} className="group flex w-full min-w-0 items-center gap-3 py-2 text-left">
        <span className="relative h-[76px] w-[112px] shrink-0 overflow-hidden rounded-lg bg-[var(--surface-active)]">
          {image ? <img src={resolveMediaUrl(image)} alt="" loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"/> : video ? <video src={video} muted playsInline preload="metadata" className="h-full w-full object-cover"/> : <span className="flex h-full items-center justify-center text-[var(--text-secondary)]"><Compass size={20}/></span>}
          <span className="absolute bottom-1 left-1 rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-theme-accent-bright">Featured</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[10px] font-semibold uppercase tracking-[.16em] text-theme-accent-base">Discover pick</span>
          <span id="featured-heading" className="mt-1 block line-clamp-2 text-sm font-semibold leading-snug text-white">{title}</span>
          {description && <span className="mt-1 block line-clamp-1 text-xs text-[var(--text-secondary)]">{description}</span>}
        </span>
        <ArrowRight size={17} className="mr-1 shrink-0 text-[var(--text-secondary)] transition group-hover:translate-x-0.5 group-hover:text-theme-accent-bright"/>
      </button>
    </motion.section>
  );
}
function SectionHeading({ title, subtitle, action, onAction }: any) { return <div className="mb-3 flex items-end justify-between gap-4"><div><h2 className="text-xs font-semibold tracking-[.17em] text-theme-accent-bright">{title}</h2>{subtitle && <p className="mt-1 text-xs text-[var(--text-muted)]">{subtitle}</p>}</div>{action && <button type="button" onClick={onAction} className="flex min-h-9 items-center gap-1 text-xs text-theme-accent-bright hover:text-theme-accent-light">{action}<ChevronRight size={14}/></button>}</div>; }
function TrendingSection({ items, open, setCategory, hideEmpty }: any) { if (!items.length) return hideEmpty ? null : <EmptyState title="Nothing is trending yet." actionLabel="Explore creators" onAction={() => setCategory?.('creators')}/>; return <section><SectionHeading title="TRENDING NOW" subtitle="What is moving across VANTA" action={setCategory && 'View all'} onAction={() => setCategory?.('trending')}/><div>{items.slice(0, 6).map((item: Item, index: number) => { const creator = creatorOf(item); const top = index < 3; return <button key={item.id} type="button" onClick={() => open(item)} className="group flex w-full items-center gap-3 px-3 py-2 text-left transition hover:bg-white/[.03]"><span className={cn('w-5 shrink-0 text-center text-[11px] font-semibold tabular-nums', top ? 'text-theme-accent-base' : 'text-[var(--text-muted)]')}>{String(index + 1).padStart(2, '0')}</span><span className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-white/[.06] bg-[var(--surface-active)]">{mediaOf(item) ? <img src={mediaOf(item)} alt="" loading="lazy" className="h-full w-full object-cover transition group-hover:scale-[1.03]"/> : <span className="flex h-full items-center justify-center text-[var(--text-muted)]"><Flame size={17}/></span>}</span><span className="min-w-0 flex-1"><b className="line-clamp-1 text-sm font-medium text-[#e8e8e8]">{isVideo(item) ? reelDisplayTitle(item) : item.title || item.content || item.description || 'Trending on VANTA'}</b><small className="mt-0.5 block truncate text-xs text-[var(--text-muted)]">{creator.fullName || creator.username || item.category || 'VANTA'} · {count(engagement(item))} interactions</small></span><ChevronRight size={15} className="shrink-0 text-[var(--text-muted)] transition group-hover:translate-x-0.5 group-hover:text-theme-accent-bright"/></button>; })}</div></section>; }
function CreatorSection({ title, subtitle, profiles, follow, open, hideEmpty, setCategory }: any) { if (!profiles.length) return hideEmpty ? null : <EmptyState title="No creators to show yet." actionLabel="Explore VANTA" onAction={() => setCategory?.('forYou')}/>; return <section><SectionHeading title={title} subtitle={subtitle}/><div>{profiles.map((profile: Item) => <article key={profile.id} className="flex min-w-0 items-center gap-3 px-3 py-2.5 transition-colors hover:bg-white/[.035] sm:gap-4 sm:px-4"><button type="button" onClick={() => open(profile)} className="shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-theme-accent-base"><Avatar userId={profile.id} src={profile.profile?.avatarUrl || profile.avatarUrl || profile.avatar} alt={profile.username || 'Creator'} size="md"/></button><button type="button" onClick={() => open(profile)} className="min-w-0 flex-1 text-left"><b className="flex min-w-0 items-center gap-1 truncate text-sm font-semibold text-[#f5f5f5]">{profile.fullName || profile.username}{profile.verified && <Verified type={profile.verificationType} />}</b><small className="mt-0.5 block truncate text-xs text-[var(--text-secondary)]">@{profile.username} <span className="text-[#555]">·</span> {count(profileFollowers(profile))} followers</small>{profile.bio && <p className="mt-1 hidden max-w-2xl truncate text-xs text-[var(--text-secondary)] sm:block">{profile.bio}</p>}</button><FollowButton active={Boolean(profile.following || profile.isFollowing)} onClick={() => follow(profile)}/></article>)}</div></section>; }
function ReelMedia({ item }: { item: Item }) {
  const thumbnail = thumbnailOf(item);
  const video = videoSourceOf(item);
  const [failed, setFailed] = useState(false);
  if (thumbnail && !failed) return <img src={thumbnail} alt={item.title || item.caption || 'Reel'} loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.025]"/>;
  if (video) return <video src={video} poster={thumbnail || undefined} muted playsInline preload="metadata" onLoadedMetadata={event => { const element = event.currentTarget; if (!thumbnail && element.currentTime === 0 && Number.isFinite(element.duration) && element.duration > 0) { try { element.currentTime = Math.min(0.1, element.duration / 2); } catch { /* metadata-only preview */ } } }} aria-label={item.title || item.caption || 'Reel preview'} className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.025]"/>;
  // Proper visual fallback — never leave the media container blank when a Reel exists.
  return <span className="flex h-full w-full items-center justify-center bg-[var(--surface)] text-[var(--text-muted)]"><Play size={25}/></span>;
}
function ReelSection({ items, open, setCategory }: any) { if (!items.length) return <EmptyState title="No Reels to discover yet." description="Check back as creators publish new short videos."/>; return <section><SectionHeading title="TRENDING REELS" subtitle="Short stories with momentum" action={setCategory && 'View all'} onAction={() => setCategory?.('reels')}/><div className="grid grid-cols-2 gap-3  ">{items.slice(0, setCategory ? 8 : items.length).map((item: Item) => { const creator = creatorOf(item); return <button key={item.id} type="button" onClick={() => open(item)} className="group relative aspect-[9/16] overflow-hidden rounded-lg border border-white/[.08] bg-[var(--surface)] text-left"><ReelMedia item={item}/><div className="absolute inset-0 bg-[linear-gradient(180deg,transparent_45%,rgba(0,0,0,.92)_100%)]"/><span className="absolute left-3 top-3 flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-black/55 text-theme-accent-bright backdrop-blur"><Play size={14} fill="currentColor"/></span><span className="absolute inset-x-3 bottom-3"><b className="line-clamp-2 text-xs font-semibold leading-4 text-white">{item.title || item.caption || item.description || 'VANTA Reel'}</b><small className="mt-1 flex items-center justify-between text-[10px] text-[#b8b8b8]"><span className="truncate">@{creator.username || 'creator'}</span><span className="flex items-center gap-1"><Eye size={10}/>{count(item.views || item.viewCount)}</span></small></span></button>; })}</div></section>; }
function LiveSection({ items, open, setCategory }: any) { if (!items.length) return <EmptyState icon={Radio} title="No one is live right now." description="Check back soon or explore another category."/>; return <section><SectionHeading title="LIVE NOW" subtitle="Join conversations as they happen" action={setCategory && 'View all'} onAction={() => setCategory?.('live')}/><div className="grid gap-4  ">{items.slice(0, setCategory ? 6 : items.length).map((item: Item) => { const creator = creatorOf(item); const category = categoryName(item.category); return <button key={item.id} type="button" onClick={() => open(item)} className="group text-left"><span className="relative block aspect-video overflow-hidden rounded-lg border border-white/[.08] bg-[var(--surface)]">{mediaOf(item) ? <img src={mediaOf(item)} alt="" loading="lazy" className="h-full w-full object-cover transition group-hover:scale-[1.02]"/> : <span className="flex h-full items-center justify-center text-[var(--text-muted)]"><Radio size={22}/></span>}<span className="absolute left-2 top-2 flex items-center gap-1.5 rounded bg-[#921f2a] px-2 py-1 text-[9px] font-bold tracking-[.12em] text-white"><i className="h-1.5 w-1.5 animate-pulse rounded-full bg-white"/>LIVE</span><span className="absolute bottom-2 right-2 flex items-center gap-1 rounded bg-black/75 px-2 py-1 text-[9px] text-white"><Eye size={10}/>{count(item.viewerCount || item.viewers)}</span></span><span className="mt-2.5 flex items-center gap-2"><span className="relative grid h-9 w-9 shrink-0 place-items-center"><span aria-hidden="true" className="absolute inset-[-3px] rounded-full border-2 border-[#e43d4b] animate-pulse"/><Avatar userId={creator.id} src={creator.profile?.avatarUrl || creator.avatarUrl || creator.avatar} alt={creator.username || 'Creator'} size="sm" className="relative z-10 ring-2 ring-[#e43d4b]"/></span><span className="min-w-0"><b className="block truncate text-sm font-medium text-[#e8e8e8]">{item.title || 'Live on VANTA'}</b><small className="flex items-center gap-1.5 truncate text-[var(--text-muted)]"><span className="font-bold tracking-[.1em] text-[#ef5660]">LIVE</span><span className="truncate">{creator.fullName || creator.username}{category ? ` · ${category}` : ''}</span></small></span></span></button>; })}</div></section>; }
function CommunitySection({ items, join, open, setCategory, hideEmpty }: { items: Item[]; join: (item: Item) => void; open: (item: Item) => void; setCategory?: (category: Category) => void; hideEmpty?: boolean }) {
  if (!items.length) return hideEmpty ? null : <EmptyState icon={Users} title="Nothing here yet." description="Public Groups and Channels will appear here as people create them."/>;
  return <section>
    <SectionHeading title="COMMUNITIES TO EXPLORE" subtitle="Public Groups and Channels on VANTA" action={setCategory && 'View all'} onAction={() => setCategory?.('communities')}/>
    <div className="grid gap-2">
      {items.slice(0, setCategory ? 6 : items.length).map(item => {
        const active = Boolean(item.joined || item.isMember);
        const channel = isChannelCommunity(item);
        return <article key={item.id} className="flex min-w-0 items-center gap-2.5 rounded-xl border border-white/[.08] bg-[var(--surface)] p-3 transition hover:border-theme-accent-base/30">
          <button type="button" onClick={() => open(item)} className="shrink-0 rounded-lg focus-visible:ring-2 focus-visible:ring-theme-accent-base" aria-label={`Open ${item.name || 'community'}`}><CommunityAvatar item={item}/></button>
          <button type="button" onClick={() => open(item)} className="min-w-0 flex-1 text-left">
            <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <b className="max-w-full truncate text-sm font-semibold text-[var(--text-primary)]">{item.name}</b>
              <span className="inline-flex max-w-full items-center gap-1 whitespace-nowrap text-[10px] leading-4 text-theme-accent-bright">{channel ? <Hash size={11} className="shrink-0"/> : <Users size={11} className="shrink-0"/>}{channel ? 'CHANNEL' : 'GROUP'} · {count(item._count?.members ?? item.membersCount)} members</span>
            </span>
            <span className="mt-1 line-clamp-2 block text-xs leading-4 text-[var(--text-secondary)]">{item.description || item.category || (channel ? 'A public channel on VANTA.' : 'A public group on VANTA.')}</span>
          </button>
          <button type="button" disabled={item.isPrivate} aria-pressed={active} onClick={() => join(item)}
            className={cn('min-h-9 min-w-[64px] shrink-0 rounded-lg px-2.5 text-xs font-semibold transition active:scale-[.97] disabled:cursor-not-allowed disabled:opacity-45', active ? 'border border-theme-accent-base/45 bg-theme-accent-base/10 text-theme-accent-bright hover:bg-theme-accent-base/15' : 'bg-theme-accent-base text-theme-accent-tint-deep hover:bg-theme-accent-bright')}>
            {item.isPrivate ? 'Private' : active ? 'Joined' : 'Join'}
          </button>
        </article>;
      })}
    </div>
  </section>;
}
function PostSection({ title, items, mutate, comment, share, openProfile }: any) { if (!items.length) return null; return <section><SectionHeading title={title} subtitle="Conversations getting strong engagement"/><div className="grid gap-3">{items.map((item: Item) => { const creator = creatorOf(item); return <article key={item.id} className="overflow-hidden rounded-lg bg-[var(--surface)]"><header className="flex items-center gap-3 p-3"><button type="button" onClick={() => openProfile(creator.username)}><Avatar userId={creator.id} src={creator.profile?.avatarUrl || creator.avatarUrl || creator.avatar} alt={creator.username || 'Creator'} size="sm"/></button><button type="button" onClick={() => openProfile(creator.username)} className="min-w-0 text-left"><b className="block truncate text-xs font-semibold text-[#e8e8e8]">{creator.fullName || creator.username || 'VANTA creator'}</b><small className="block truncate text-[var(--text-muted)]">@{creator.username}</small></button></header>{(item.content || item.description) && <p className="line-clamp-3 px-3 pb-3 text-sm leading-5 text-[#c8c8c8]">{item.content || item.description}</p>}{(videoSourceOf(item) || mediaOf(item)) && <button type="button" onClick={() => location.assign(`/post/${cleanId(item)}`)} className="block aspect-[4/3] w-full overflow-hidden bg-[#080808]">{videoSourceOf(item) || isVideoSource(mediaOf(item)) ? <video src={videoSourceOf(item) || mediaOf(item)} poster={thumbnailOf(item) || undefined} muted playsInline preload="metadata" onLoadedMetadata={event => { const element = event.currentTarget; if (!thumbnailOf(item) && element.currentTime === 0 && Number.isFinite(element.duration) && element.duration > 0) { try { element.currentTime = Math.min(0.1, element.duration / 2); } catch { /* metadata-only preview */ } } }} aria-label={item.content || 'Post media'} className="h-full w-full object-cover"/> : <img src={mediaOf(item)} alt={item.content || 'Post'} loading="lazy" className="h-full w-full object-cover"/>}</button>}<footer className="flex items-center p-1"><Action icon={Heart} label={item.liked ? 'Unlike post' : 'Like post'} active={item.liked} value={count(item.likes || item._count?.likes)} onClick={() => mutate(item, 'like')}/><Action icon={MessageCircle} label="Open comments" value={count(item.comments || item._count?.comments)} onClick={() => comment(item)}/><Action icon={Share2} label="Share post" value={count(item.shares)} onClick={() => share(item)}/><Action icon={Bookmark} label={item.saved ? 'Remove saved post' : 'Save post'} active={item.saved} onClick={() => mutate(item, 'save')}/></footer></article>; })}</div></section>; }

function Action({ icon: Icon, label, value, active, onClick }: any) { return <button type="button" onClick={onClick} aria-label={label} aria-pressed={active} className={cn('flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-md text-[11px] text-[var(--text-muted)] transition hover:bg-white/[.045] hover:text-white', active && 'text-theme-accent-base')}>{Icon === Bookmark ? <BookmarkIcon size={16} saved={Boolean(active)} /> : <Icon size={16} className={active ? 'fill-current' : ''}/>}{value && <span>{value}</span>}</button>; }
function FollowButton({ active, onClick }: { active: boolean; onClick: () => void }) { return <button type="button" onClick={onClick} aria-pressed={active} className={cn('min-h-9 shrink-0 rounded-lg px-3 text-xs font-semibold transition active:scale-[.97]', active ? 'border border-theme-accent-base/45 bg-theme-accent-base/10 text-theme-accent-bright hover:bg-theme-accent-base/15' : 'bg-theme-accent-base text-theme-accent-tint-deep hover:bg-theme-accent-bright')}>{active ? 'Following' : 'Follow'}</button>; }
function Verified({ type }: { type?: string }) {
  const normalized = String(type || '').toUpperCase();
  const badgeType = normalized === 'BLUE' || normalized === 'GOLD' ? normalized : 'NONE';
  return <VerificationBadge type={badgeType} size="sm" />;
}
function CommunityAvatar({ item, small = false }: { item: Item; small?: boolean }) { const className = small ? 'h-10 w-10' : 'h-14 w-14'; return <span className={cn('flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/[.08] bg-[var(--surface-active)] text-[var(--text-secondary)]', className)}>{item.avatar || item.bannerUrl ? <img src={resolveMediaUrl(item.avatar || item.bannerUrl)} alt="" loading="lazy" className="h-full w-full object-cover"/> : isChannelCommunity(item) ? <Hash size={small ? 16 : 20}/> : <Users size={small ? 16 : 20}/>}</span>; }
function SidebarPanel({ title, children }: any) { return <section className="pb-5"><h2 className="mb-2 text-[10px] font-semibold tracking-[.18em] text-[var(--text-secondary)]">{title}</h2>{children}</section>; }
function CreatorRow({ profile, open, follow }: any) { return <div className="flex items-center gap-3 py-2.5"><button type="button" onClick={open}><Avatar userId={profile.id} src={profile.profile?.avatarUrl || profile.avatarUrl || profile.avatar} alt={profile.username || 'Creator'} size="md"/></button><button type="button" onClick={open} className="min-w-0 flex-1 text-left"><b className="flex items-center gap-1 truncate text-sm font-medium text-[#d8d8d8]">{profile.fullName || profile.username}{profile.verified && <Verified type={profile.verificationType} />}</b><small className="block truncate text-[var(--text-muted)]">@{profile.username}</small></button><FollowButton active={Boolean(profile.following || profile.isFollowing)} onClick={follow}/></div>; }
function LiveRow({ stream, open }: any) { const creator = creatorOf(stream); return <button type="button" onClick={open} className="flex w-full items-center gap-3 rounded-lg py-2.5 text-left"><span className="relative"><Avatar userId={creator.id} src={creator.profile?.avatarUrl || creator.avatarUrl || creator.avatar} alt={creator.username || 'Creator'} size="md"/><i className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 animate-pulse rounded-full bg-[#a42330] ring-2 ring-[#050505]"/></span><span className="min-w-0"><b className="block truncate text-sm font-medium text-[#d8d8d8]">{creator.fullName || creator.username || stream.title}</b><small className="flex items-center gap-1 text-[var(--text-muted)]"><Eye size={11}/>{count(stream.viewerCount || stream.viewers)} watching</small></span></button>; }
function SmallEmpty({ text }: { text: string }) { return <p className="py-4 text-xs leading-5 text-[var(--text-muted)]">{text}</p>; }
function EmptyState({ icon: Icon = Compass, title, actionLabel = 'Explore VANTA', onAction }: any) { return <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-white/[.08] bg-[var(--surface)] px-4 py-7 text-center"><span className="grid h-9 w-9 place-items-center rounded-full bg-theme-accent-base/[.10] text-theme-accent-soft"><Icon size={17}/></span><p className="text-sm font-medium text-[#d8d8d8]">{title}</p><button type="button" onClick={onAction || (() => window.scrollTo({ top: 0, behavior: 'smooth' }))} className="mt-1 min-h-9 rounded-lg bg-theme-accent-base px-4 py-2 text-xs font-semibold text-theme-accent-tint-deep transition hover:bg-theme-accent-soft">{actionLabel}</button></div>; }
function ErrorState({ retry }: { retry: () => void }) { return <ScreenFeedback kind="error" title="Couldn’t load Discover." description="VANTA could not reach the discovery services." actionLabel="Try again" onAction={retry} />; }
function DiscoverSkeleton() { return <div className="space-y-9" role="status" aria-label="Loading Discover" aria-busy="true"><div className="aspect-[16/9] min-h-[220px] animate-pulse rounded-lg bg-white/[.045]"/><div><div className="mb-4 h-3 w-28 animate-pulse rounded bg-white/[.06]"/><div className="grid gap-px overflow-hidden rounded-lg ">{[1,2,3,4].map(item => <div key={item} className="h-14 animate-pulse bg-white/[.04]"/>)}</div></div><div><div className="mb-4 h-3 w-36 animate-pulse rounded bg-white/[.06]"/><div className="grid gap-3 ">{[1,2,3].map(item => <div key={item} className="h-44 animate-pulse rounded-lg bg-white/[.04]"/>)}</div></div></div>; }
function ShareSheet({ close, share }: any) { return <><motion.button initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close} aria-label="Close share options" className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm"/><motion.section role="dialog" aria-modal="true" aria-label="Share post" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 18 }} className="fixed bottom-0 left-0 right-0 z-50 mx-auto max-w-lg rounded-t-lg border border-white/[.1] bg-[var(--surface)] p-5 shadow-2xl    "><div className="mb-4 flex items-center justify-between"><h2 className="font-semibold">Share post</h2><button type="button" onClick={close} aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-white/[.05] hover:text-white"><X size={18}/></button></div><div className="grid grid-cols-3 gap-2">{[['COPY_LINK', 'Copy link'], ['NATIVE', 'Share'], ['MESSAGE', 'Message']].map(([id, label]) => <button key={id} type="button" onClick={() => share(id)} className="rounded-lg border border-white/[.08] p-4 text-xs text-[#b8b8b8] hover:bg-white/[.05]"><Share2 size={19} className="mx-auto mb-2 text-theme-accent-bright"/>{label}</button>)}</div></motion.section></>; }