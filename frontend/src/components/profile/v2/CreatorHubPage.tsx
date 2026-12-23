'use client';
import Link from 'next/link';
import IntentPrompt from '@/components/social/IntentPrompt';


import { blockSuspendedAction } from '@/lib/suspensionActions';
import DeleteConfirmDialog from '@/components/ui/DeleteConfirmDialog';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence } from 'framer-motion';
import { Film, Heart, Image as ImageIcon, Info, MessageCircle, RefreshCw, X } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useContentCreation } from '@/components/create/ContentCreationContext';
import { apiDelete, apiGet, apiPost } from '@/lib/apiClient';
import GiftPicker, { type GiftCatalogItem } from '@/components/social/GiftPicker';
import { detailPathFor } from '@/lib/feedIdentity';
import FeedPostMoreSheet from '@/components/social/FeedPostMoreSheet';
import PeopleSuggestions from '@/components/social/PeopleSuggestions';
import PullToRefresh from '@/components/ui/PullToRefresh';
import FeedPostRepostSheet from '@/components/social/FeedPostRepostSheet';
import { applyProfileRepostResult, type RepostKind } from '@/lib/profileRepostState';
import { useToast } from '@/components/ui/Toast';
import { openHomeProfilePostShare } from '@/lib/homeProfilePostShare';
import { canDownloadPostVideo, downloadPostVideo } from '@/lib/postVideoDownload';
import ShareLinkPopup from '@/components/ui/ShareLinkPopup';
import ProfileContent from './ProfileContent';
import ProfileHeader from './ProfileHeader';
import { ProfileSkeleton, ContentSkeleton } from './ProfileSkeleton';
import { canLoadProfileContent } from './profileContentReady';
import FollowerRewardGiftBox from '@/components/rewards/FollowerRewardGiftBox';
import type { ProfileData, ProfileItem, ProfileTab } from './profileTypes';
import { cleanPostId, finite, formatCount, postOnly, unwrap } from './profileTypes';

const TABS: Array<{ id: ProfileTab; label: string; icon: typeof Film; ownOnly?: boolean }> = [
  { id: 'posts', label: 'Posts', icon: MessageCircle },
  { id: 'reposts', label: 'Reposts', icon: RefreshCw },
  { id: 'reels', label: 'Reels', icon: Film },
  { id: 'media', label: 'Media', icon: ImageIcon },
  { id: 'likes', label: 'Likes', icon: Heart, ownOnly: true },
];

const emptyContent = (): Record<ProfileTab, ProfileItem[]> => ({ posts: [], reels: [], live: [], media: [], likes: [], reposts: [] });
const errorStatus = (reason: any) => Number(reason?.statusCode ?? reason?.status ?? reason?.response?.status) || 0;
const normalizeProfileItem = (item: any, likedTab = false): ProfileItem => {
  const post = item?.post || item || {};
  const liked = likedTab || (typeof post.liked === 'boolean' ? post.liked : typeof post.isLiked === 'boolean' ? post.isLiked : Array.isArray(post.likes) && post.likes.length > 0);
  const likes = post.likesCount ?? (typeof post.likes === 'number' ? post.likes : post._count?.likes ?? (Array.isArray(post.likes) ? post.likes.length : 0));
  return { ...post, liked, likes } as ProfileItem;
};
const nextCursorFrom = (value: any): string | undefined => {
  const candidates = [value?.nextCursor, value?.data?.nextCursor, value?.data?.data?.nextCursor];
  return candidates.find((cursor) => typeof cursor === 'string' && cursor.length > 0);
};

export default function CreatorHubPage({ username }: { username?: string }) {
  const { token, refreshToken, user, isLoading: authLoading } = useAuth(); const router = useRouter(); const toast = useToast();
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const downloadPost = async (target: ProfileItem) => { if (downloadingId) return; setDownloadingId(target.id); await downloadPostVideo(target, toast, p => { setDownloadProgress(p); if (p === null) setDownloadingId(null); }); };
  const { openPostModal, openQuotePost } = useContentCreation();
  // Route params are normally decoded by Next.js; malformed percent escapes must not crash the profile.
  const normalized = (() => {
    if (!username || username === 'me') return '';
    try { return decodeURIComponent(username).replace(/^@/, ''); }
    catch { return username.replace(/^@/, ''); }
  })();
  const own = !normalized || (!!user?.username && normalized.toLowerCase() === user.username.toLowerCase());
  const [profile, setProfile] = useState<ProfileData | null>(null); const [tab, setTab] = useState<ProfileTab>('posts');
  const [content, setContent] = useState(emptyContent); const [nextCursor, setNextCursor] = useState<Partial<Record<ProfileTab, string>>>({}); const [loadingMore, setLoadingMore] = useState(false); const [loading, setLoading] = useState(true); const [contentLoading, setContentLoading] = useState(true);
  const [contentError, setContentError] = useState(''); const [loadedEndpoint, setLoadedEndpoint] = useState(''); const [contentRetry, setContentRetry] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [unfollowOpen, setUnfollowOpen] = useState(false);
  const [deletePostFor, setDeletePostFor] = useState<ProfileItem>();
  const [followPending, setFollowPending] = useState(false);
  const [suggestionsRefresh, setSuggestionsRefresh] = useState(0);
  const [profileShareOpen, setProfileShareOpen] = useState(false);
  const [repostFor, setRepostFor] = useState<ProfileItem>(); const [moreFor, setMoreFor] = useState<ProfileItem>();
  const shareHandledRef = useRef(false);
  const [repostBusy, setRepostBusy] = useState(false);
  const repostLock = useRef(false);
  const [giftFor, setGiftFor] = useState<ProfileItem>(); const [gifts, setGifts] = useState<GiftCatalogItem[]>([]); const [balance, setBalance] = useState(0);
  const profileRequest = useRef(0);
  const scrollRef = useRef<HTMLElement | null>(null);
  const tabAnchor = useRef<HTMLDivElement>(null);
  const [tabsPinned, setTabsPinned] = useState(false);
  const paginationRequest = useRef(0);
  const contentRequest = useRef(0);
  const paginationInFlight = useRef(false);
  const pendingPostActionsRef = useRef(new Set<string>());
  const followInFlightRef = useRef(false);
  const deleteInFlightRef = useRef(false);
  const giftRequestRef = useRef(0);

  const loadProfile = useCallback(async (quiet = false) => {
    if (authLoading) return;
    if (own && !token && refreshToken) return;
    if (own && !token) { setLoading(false); router.replace('/login?next=/profile'); return; }
    const requestId = ++profileRequest.current;
    if (!quiet) setLoading(true);
    setError(null);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    try {
      const nextProfile = await apiGet<ProfileData>(own ? '/api/profiles/me' : `/api/profiles/public/${encodeURIComponent(normalized)}`, token || undefined, { skipCache: true, signal: controller.signal });
      if (requestId !== profileRequest.current) return;
      if (own && user?.id && nextProfile.id !== user.id) {
        setProfile(null); setError('unauthorized'); return;
      }
      setProfile(nextProfile);
    }
    catch (reason: any) {
      if (requestId !== profileRequest.current) return;
      const status = errorStatus(reason);
      // Restricted accounts carry their own machine-readable code - they must
      // never collapse into the generic private-profile state.
      const code = String(reason?.data?.code || reason?.code || '');
      const kind = status === 404
        ? 'not-found'
        : code === 'ACCOUNT_SUSPENDED'
          ? 'account-suspended'
          : code === 'ACCOUNT_BANNED'
            ? 'account-banned'
            : status === 401 || status === 403
              ? 'unauthorized'
              : reason?.message || 'This profile could not be loaded.';
      setError(kind);
    }
    finally { window.clearTimeout(timeout); if (requestId === profileRequest.current) setLoading(false); }
  }, [authLoading, normalized, own, refreshToken, router, token, user?.id]);

  useEffect(() => { void loadProfile(); return () => { profileRequest.current += 1; }; }, [loadProfile]);
  useEffect(() => {
    setProfileShareOpen(false); setTab('posts'); setContent(emptyContent()); setNextCursor({}); setLoadedEndpoint(''); setContentError(''); setTabsPinned(false);
  }, [normalized, user?.id]);

  const endpoint = useMemo(() => {
    const prefix = own ? '/api/profiles/me' : `/api/profiles/public/${encodeURIComponent(normalized)}`;
    if (tab === 'posts' || tab === 'media' || tab === 'reels' || tab === 'reposts') return `${prefix}/${tab}`;
    if (tab === 'live') return `${prefix}/livestreams`;
    if (tab === 'likes' && own) return '/api/profiles/me/likes';
    return '';
  }, [normalized, own, tab]);

  const profileId = profile?.id;
  const profileUsername = profile?.username;
  const contentIdentity = own ? user?.id || profileId : profileId;
  const contentReady = canLoadProfileContent({ own, authLoading, token, viewerId: user?.id, profileId, profileUsername, username: normalized });
  useEffect(() => {
    paginationRequest.current += 1;
    const requestId = ++contentRequest.current;
    if (!contentReady) return;
    if (!endpoint) { setContent(current => ({ ...current, [tab]: [] })); setNextCursor(current => ({ ...current, [tab]: undefined })); setContentLoading(false); setContentError(''); return; }
    let active = true; setContentLoading(true); setContentError(''); setLoadedEndpoint(endpoint);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      if (!active || requestId !== contentRequest.current) return;
      setContentError(`Unable to load ${tab}. Please try again.`);
      setContentLoading(false);
      controller.abort();
    }, 15000);
    apiGet<any>(`${endpoint}?limit=24`, token || undefined, { skipCache: true, signal: controller.signal })
      .then(result => {
        if (!active || requestId !== contentRequest.current) return;
        const rows = postOnly(unwrap(result)).map(item => normalizeProfileItem(item, tab === 'likes'));
        setContent(current => ({ ...current, [tab]: rows }));
        setNextCursor(current => ({ ...current, [tab]: nextCursorFrom(result) }));
      })
      .catch((reason: any) => {
        if (!active || requestId !== contentRequest.current || reason?.statusCode === 499) return;
        // Surface the failure and allow retry.
        const status = errorStatus(reason);
        setContentError(status === 401 || status === 403 ? 'This content is not available to your account.' : reason?.message || `Unable to load ${tab}.`);
      })
      .finally(() => { window.clearTimeout(timeout); if (active && requestId === contentRequest.current) setContentLoading(false); });
    return () => { active = false; window.clearTimeout(timeout); controller.abort(); };
  }, [contentReady, contentIdentity, contentRetry, endpoint, normalized, own, tab, token, user?.id]);

  const refreshProfile = useCallback(async () => {
    setSuggestionsRefresh(key => key + 1);
    await Promise.all([loadProfile(true), new Promise<void>(resolve => {
      if (!profile || !endpoint) { resolve(); return; }
      const requestId = ++contentRequest.current;
      paginationRequest.current += 1;
      let settled = false;
      const controller = new AbortController();
      const timeout = window.setTimeout(() => { controller.abort(); if (requestId === contentRequest.current) { setContentError(`Unable to refresh ${tab}. Please try again.`); setContentLoading(false); } finish(); }, 15000);
      const finish = () => { if (!settled) { settled = true; window.clearTimeout(timeout); resolve(); } };
      setContentLoading(true);
      setContentError('');
      apiGet<any>(`${endpoint}?limit=24`, token || undefined, { skipCache: true, signal: controller.signal })
        .then(result => {
          if (requestId !== contentRequest.current) return;
          const rows = postOnly(unwrap(result)).map(item => normalizeProfileItem(item, tab === 'likes'));
          setContent(current => ({ ...current, [tab]: rows }));
          setNextCursor(current => ({ ...current, [tab]: nextCursorFrom(result) }));
        })
        .catch((reason: any) => {
          if (requestId === contentRequest.current && reason?.statusCode !== 499) setContentError(reason?.message || `Unable to load ${tab}.`);
        })
        .finally(() => { if (requestId === contentRequest.current) setContentLoading(false); finish(); });
    })]);
  }, [endpoint, loadProfile, profile, tab, token]);

  const loadMore = async () => {
    const requestedTab = tab;
    const cursor = nextCursor[requestedTab];
    if (!endpoint || !cursor || paginationInFlight.current || contentLoading) return;
    const requestId = paginationRequest.current;
    paginationInFlight.current = true;
    setLoadingMore(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    try {
      const result = await apiGet<any>(`${endpoint}?limit=24&cursor=${encodeURIComponent(cursor)}`, token || undefined, { skipCache: true, signal: controller.signal });
      if (paginationRequest.current !== requestId) return;
      const rows = postOnly(unwrap(result)).map(item => normalizeProfileItem(item, requestedTab === 'likes'));
      setContent(current => {
        const rowKey = (item: ProfileItem) => String(item.repostId || `${item.source || item.repostKind || ''}:${item.id}`);
        const existingIds = new Set(current[requestedTab].map(rowKey));
        return { ...current, [requestedTab]: [...current[requestedTab], ...rows.filter(item => { const key = rowKey(item); if (existingIds.has(key)) return false; existingIds.add(key); return true; })] };
      });
      setNextCursor(current => ({ ...current, [requestedTab]: nextCursorFrom(result) }));
    } catch (reason: any) {
      if (paginationRequest.current === requestId) toast.error(`Unable to load more ${requestedTab}`, reason?.message);
    } finally {
      window.clearTimeout(timeout);
      paginationInFlight.current = false;
      setLoadingMore(false);
    }
  };


  const messageProfile = async () => {
    if (!profile) return;
    if (!token) { router.push(`/login?next=${encodeURIComponent(`/profile/${profile.username}`)}`); return; }
    try {
      const result = await apiPost<any>('/api/messages/start', { participantIds: [profile.id] }, token);
      const conversationId = result?.conversation?.id || result?.id;
      if (!conversationId) throw new Error('Conversation could not be opened.');
      router.push(`/chat?conversation=${encodeURIComponent(conversationId)}`);
    } catch (reason: any) { toast.error('Could not start chat', reason?.message); }
  };
  const follow = async (fromIntent = false) => {
    if (blockSuspendedAction()) return;
    if (!profile || own || followPending || followInFlightRef.current) return;
    if (!token) return router.push(`/login?next=${encodeURIComponent(`/profile/${profile.username}`)}`);
    const wasFollowing = !!profile.isFollowing;
    if (fromIntent && wasFollowing) return;
    if (wasFollowing && !unfollowOpen) { setUnfollowOpen(true); return; }
    setUnfollowOpen(false);
    followInFlightRef.current = true;
    const targetId = profile.id;
    setFollowPending(true);
    setProfile(current => current ? { ...current, isFollowing: !wasFollowing, stats: { ...current.stats, followers: Math.max(0, finite(current.stats?.followers ?? current._count?.followers) + (wasFollowing ? -1 : 1)) } } : current);
    try {
      const result: any = wasFollowing ? await apiDelete(`/api/profiles/${profile.username}/follow`, token) : await apiPost(`/api/profiles/${profile.username}/follow`, {}, token);
      setProfile(current => current?.id === targetId ? { ...current, isFollowing: typeof result?.isFollowing === 'boolean' ? result.isFollowing : !wasFollowing, stats: { ...current.stats, followers: finite(result?.counts?.target?.followers ?? current.stats?.followers) } } : current);
      if (own === false && result?.counts?.currentUser) {
        window.dispatchEvent(new CustomEvent('vanta:profile-counts-updated', {
          detail: { userId: user?.id, counts: result.counts.currentUser },
        }));
      }
      window.dispatchEvent(new CustomEvent('vanta:follow-updated', { detail: result }));
    }
    catch (reason: any) {
      setProfile(current => current?.id === targetId ? { ...current, isFollowing: wasFollowing, stats: { ...current.stats, followers: finite(current.stats?.followers ?? current._count?.followers) + (wasFollowing ? -1 : 1) } } : current);
      if (fromIntent) throw reason;
      toast.error('Follow update failed', reason?.message);
    }
    finally { followInFlightRef.current = false; setFollowPending(false); }
  };
  const updatePost = (targetTab: ProfileTab, id: string, patch: ProfileItem) => setContent(current => ({ ...current, [targetTab]: current[targetTab].map(item => cleanPostId(item) === id ? { ...item, ...patch } : item) }));
  const togglePost = async (item: ProfileItem, mode: 'like' | 'save') => {
    if (blockSuspendedAction()) return;
    if (!token) return;
    const targetTab = tab;
    const id = cleanPostId(item);
    const actionKey = `${targetTab}:${mode}:${id}`;
    if (pendingPostActionsRef.current.has(actionKey)) return;
    pendingPostActionsRef.current.add(actionKey);
    const key = mode === 'like' ? 'liked' : 'saved';
    const was = Boolean(item[key]);
    const previousLikes = finite(item.likes ?? item._count?.likes);
    updatePost(targetTab, id, { [key]: !was, ...(mode === 'like' ? { likes: Math.max(0, previousLikes + (was ? -1 : 1)) } : {}) });
    try {
      if (mode === 'like') {
        const result: any = await apiPost(item.repostKind === 'reel' ? `/api/reels/${id}/like` : `/api/feed/${id}/like`, {}, token);
        updatePost(targetTab, id, { liked: typeof result?.liked === 'boolean' ? result.liked : !was, likes: finite(result?.likeCount ?? result?.likes ?? previousLikes + (was ? -1 : 1)) });
      } else if (item.repostKind === 'reel') {
        const result: any = await apiPost(`/api/reels/${id}/save`, {}, token);
        if (typeof result?.saved === 'boolean') updatePost(targetTab, id, { saved: result.saved });
      } else if (was) {
        await apiDelete(`/api/feed/${id}/save`, token);
      } else {
        await apiPost(`/api/feed/${id}/save`, {}, token);
      }
    } catch (reason: any) {
      updatePost(targetTab, id, { [key]: was, ...(mode === 'like' ? { likes: previousLikes } : {}) });
      toast.error('Post update failed', reason?.message);
    } finally {
      pendingPostActionsRef.current.delete(actionKey);
    }
  };
  const deletePost = async (item: ProfileItem) => {
    if (blockSuspendedAction()) return;
    if (!token) return;
    setDeletePostFor(item);
  };
  const confirmDeletePost = async () => {
    if (blockSuspendedAction()) return;
    if (!token || !deletePostFor || deleteInFlightRef.current) return;
    deleteInFlightRef.current = true;
    const item = deletePostFor;
    setDeletePostFor(undefined);
    const id = cleanPostId(item);
    const isReel = tab === 'reels' || item.repostKind === 'reel';
    const endpoint = isReel ? `/api/reels/${id}` : `/api/feed/${id}`;
    try {
      await apiDelete(endpoint, token);
      setContent(current => {
        const updated = { ...current };
        for (const bucket of Object.keys(updated) as ProfileTab[]) {
          updated[bucket] = current[bucket].filter(post => cleanPostId(post) !== id);
        }
        return updated;
      });
      if (!isReel) {
        setProfile(current => current ? {
          ...current,
          counts: { ...current.counts, posts: Math.max(0, finite(current.counts?.posts ?? current.stats?.totalPosts) - 1) },
          stats: { ...current.stats, totalPosts: Math.max(0, finite(current.stats?.totalPosts ?? current.counts?.posts) - 1) },
        } : current);
        window.dispatchEvent(new CustomEvent('vanta:profile-counts-updated', { detail: { userId: profile?.id, delta: { posts: -1 } } }));
      }
      toast.success(isReel ? 'Reel deleted' : 'Post deleted');
    }
    catch (reason: any) { toast.error(isReel ? 'Reel not deleted' : 'Post not deleted', reason?.message); }
    finally { deleteInFlightRef.current = false; }
  };
  const openGift = async (item: ProfileItem) => {
    if (blockSuspendedAction()) return;
    if (!token) {
      router.push(`/login?next=${encodeURIComponent(`/profile/${profile?.username || ''}`)}`);
      return;
    }
    const requestId = ++giftRequestRef.current;
    setGiftFor(item);
    try {
      const [catalog, wallet] = await Promise.all([
        apiGet<any>('/api/monetization/gifts', token),
        apiGet<any>('/api/monetization/wallet', token, { skipCache: true }),
      ]);
      if (requestId !== giftRequestRef.current) return;
      setGifts(unwrap(catalog) as GiftCatalogItem[]);
      setBalance(finite(wallet?.coinBalance));
    } catch (reason: any) {
      if (requestId !== giftRequestRef.current || reason?.statusCode === 499) return;
      setGiftFor(undefined);
      toast.error('Gift picker unavailable', reason?.message);
    }
  };
  const creatorOf = (item: ProfileItem) => item.author || item.user || item.creator || item.host || {};
  const sharePost = async (destination: 'COPY_LINK' | 'NATIVE' | 'MESSAGE', target?: ProfileItem) => {
    if (!target || shareHandledRef.current) return;
    shareHandledRef.current = true;
    setMoreFor(undefined);
    const id = cleanPostId(target);
    const url = `${location.origin}/${target.repostKind === 'reel' ? 'reels' : 'post'}/${id}`;
    try {
      if (destination === 'MESSAGE') {
        router.push(`/chat?share=${encodeURIComponent(url)}`);
        return; // Opening the composer is not a completed share.
      }
      if (destination === 'NATIVE') {
        await openHomeProfilePostShare(url, target.content || target.title || 'Check out this post on VANTA');
      } else {
        await navigator.clipboard.writeText(url);
        toast.success('Link copied');
      }
      if (token && target.repostKind !== 'reel') {
        void apiPost(`/api/feed/${id}/share`, { destination }, token).catch(() => {});
      }
    } catch (reason: any) {
      if (reason?.name !== 'AbortError') toast.error('Share failed', reason?.message);
    }
  };
  const patchRow = (id: string, patch: Record<string, any>) => setContent(current => Object.fromEntries(Object.entries(current).map(([key, rows]) => [key, (rows as ProfileItem[]).map(row => (cleanPostId(row) === id || row.id === id) ? { ...row, ...patch } : row)])) as typeof current);
  const repostPost = async (target: ProfileItem) => {
    if (blockSuspendedAction() || !token || repostLock.current) return;
    const id = cleanPostId(target);
    const kind: RepostKind = tab === 'reels' || target.repostKind === 'reel' ? 'reel' : 'post';
    repostLock.current = true;
    setRepostBusy(true);
    try {
      const result = await apiPost<{ reposted: boolean; reposts: number }>(`/api/${kind === 'reel' ? 'reels' : 'feed'}/${encodeURIComponent(id)}/repost`, {}, token);
      if (typeof result?.reposted !== 'boolean' || !Number.isFinite(result.reposts)) throw new Error('Invalid repost response');
      paginationRequest.current += 1;
      setContent(current => applyProfileRepostResult(current, id, kind, result, own));
      setRepostFor(undefined);
    } catch (reason: any) { toast.error('Repost failed', reason?.message); }
    finally { repostLock.current = false; setRepostBusy(false); }
  };
  const quotePost = (target: ProfileItem) => { const kind = target.repostKind === 'reel' ? 'reel' : 'post'; const path = `/${kind === 'reel' ? 'reels' : 'post'}/${cleanPostId(target)}`; setRepostFor(undefined); openQuotePost({ kind, id: cleanPostId(target), url: `${location.origin}${path}`, path }); };

  useEffect(() => {
    const root = scrollRef.current;
    const anchor = tabAnchor.current;
    if (!root || !anchor || loading || authLoading || error) return;
    const update = () => {
      const safe = parseFloat(getComputedStyle(anchor).getPropertyValue('--profile-sticky-top')) || 0;
      // Resolve env()/var() via the computed sticky top, which is expressed in px.
      const nav = anchor.nextElementSibling;
      const top = nav ? parseFloat(getComputedStyle(nav).top) || safe : safe;
      setTabsPinned(anchor.getBoundingClientRect().top <= root.getBoundingClientRect().top + top + 1);
    };
    root.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    if (anchor.parentElement) resize?.observe(anchor.parentElement);
    update();
    return () => { root.removeEventListener('scroll', update); window.removeEventListener('resize', update); resize?.disconnect(); };
  }, [authLoading, loading, error, profileId]);

  if (authLoading || loading) return <ProfileSkeleton />;
  if (error || !profile) return <ProfileFailure kind={error || 'error'} retry={() => void loadProfile()} />;
  const avatar = profile.avatarUrl || profile.profile?.avatarUrl || profile.avatar || '';

  return <PullToRefresh onRefresh={refreshProfile} ariaLabel="Profile feed" className="profile-pull-refresh" scrollRef={scrollRef}>
    <main data-vanta-page="profile" className="profile-page">
    {!own && token && profile.username.toLowerCase() === normalized.toLowerCase() &&
      <IntentPrompt kind="follow" name={profile.username} done={{ follow: profile.isFollowing }} confirm={() => follow(true)} />}
    <ProfileHeader profile={profile} own={own} onFollow={() => { void follow(); }} onMessage={() => { void messageProfile(); }} onGift={() => { void openGift(profile); }} onShare={() => setProfileShareOpen(true)} onPeople={kind => {
      const path = `/profile/${encodeURIComponent(profile.username)}/connections?tab=${kind}`;
      router.push(token ? path : `/login?next=${encodeURIComponent(path)}`);
    }} followPending={followPending} />
    {!own && <FollowerRewardGiftBox creatorUsername={profile.username} token={token} />}
    {!own && token && user?.id && profile.isFollowing && !followPending && profile.username.toLowerCase() === normalized.toLowerCase() &&
      <div className="px-3 sm:px-6"><PeopleSuggestions key={`${user.id}:${profile.id}`} viewerId={user.id} token={token} fromUsername={profile.username} refreshKey={suggestionsRefresh} /></div>}
    <div ref={tabAnchor} className="profile-tab-anchor" aria-hidden="true" />
    <div className={`profile-sticky-nav ${tabsPinned ? 'is-pinned' : ''}`}>
    <div className="profile-compact-identity" aria-hidden={!tabsPinned}><strong>{profile.fullName || profile.displayName || profile.username}</strong><span>{formatCount(profile.stats?.posts ?? profile.stats?.totalPosts ?? profile.counts?.posts ?? profile._count?.posts)} posts</span></div>
    <nav className="profile-tabs" aria-label="Profile content">{TABS.filter(item => !item.ownOnly || own).map(({ id, label, icon: Icon }) => <button key={id} className={tab === id ? 'active' : ''} aria-label={label} aria-current={tab === id ? 'page' : undefined} onClick={() => { if (id !== tab) { setContentLoading(true); setContentError(''); setTab(id); } }}><Icon size={16} strokeWidth={tab === id ? 2.4 : 1.9} /><span className="tab-label">{label}</span></button>)}</nav></div>
    {tab === 'reposts' && token && profile.id && <ProfileReplies key={profile.id + ':' + user?.id} owner={profile.id} token={token} own={Boolean(own)}/>}
    <section className="profile-content" aria-live="polite">{contentLoading || loadedEndpoint !== endpoint ? <ContentSkeleton /> : contentError ? <ContentError message={contentError} retry={() => setContentRetry(value => value + 1)} /> : <><ProfileContent tab={tab} rows={content[tab]} profile={profile} own={own} router={router} currentUserId={user?.id} onLike={item => void togglePost(item, 'like')} onSave={item => void togglePost(item, 'save')} onComment={item => router.push(tab === 'reels' || (tab === 'reposts' && item.repostKind === 'reel') ? `/reels/${encodeURIComponent(cleanPostId(item))}` : `/post/${encodeURIComponent(cleanPostId(item))}/reply`)} onGift={item => void openGift(item)} onDelete={item => void deletePost(item)} onShare={setRepostFor} onShareLink={item => { void navigator.clipboard?.writeText(`${location.origin}/${item.repostKind === 'reel' ? 'reels' : 'post'}/${cleanPostId(item)}`).then(() => toast.success('Link copied')).catch(() => toast.error('Could not copy link')); }} onFollow={() => { void follow(); }} onMore={target => { shareHandledRef.current = false; setMoreFor(target); }} onCreate={own ? openPostModal : undefined} />{nextCursor[tab] && <div className="profile-load-more"><button className="profile-button" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? 'Loading…' : 'Load more'}</button></div>}</>}</section>
    <AnimatePresence>{giftFor && token && <GiftPicker gifts={gifts} balance={balance} recipient={{ id: profile.id, username: profile.username, fullName: profile.fullName || profile.displayName || profile.username, avatar }} token={token} videoId={giftFor.id !== profile.id && (tab === 'reels' || giftFor.repostKind === 'reel') ? cleanPostId(giftFor) : undefined} initialGift={null} onClose={() => { giftRequestRef.current += 1; setGiftFor(undefined); }} onSent={(remaining, _amount, _gift, quantity = 1) => { setBalance(remaining); const sent = giftFor; if (sent && sent.id !== profile.id) patchRow(cleanPostId(sent), { isGifted: true, tips: Number(sent.tips ?? sent.tipCount ?? sent.giftsReceived ?? sent.gifts ?? 0) + quantity, gifts: Number(sent.gifts ?? 0) + quantity }); }} />}{repostFor && token && <FeedPostRepostSheet isReposted={Boolean(repostFor.isReposted)} busy={repostBusy} close={() => { if (!repostBusy) setRepostFor(undefined); }} repost={() => void repostPost(repostFor)} quote={() => quotePost(repostFor)} />}{moreFor && token && <FeedPostMoreSheet mediaTarget={{ path: detailPathFor(moreFor), creator: profile.id }} item={moreFor} download={canDownloadPostVideo(moreFor) ? () => void downloadPost(moreFor) : undefined} downloadProgress={downloadingId === moreFor.id ? downloadProgress : null} downloading={Boolean(downloadingId)} share={destination => void sharePost(destination, moreFor)} isOwn={creatorOf(moreFor).id === user?.id} close={() => setMoreFor(undefined)} openProfile={() => { const creator = creatorOf(moreFor); setMoreFor(undefined); router.push(creator.username ? `/profile/${creator.username}` : '/profile'); }} save={() => { void togglePost(moreFor, 'save'); setMoreFor(undefined); }} remove={() => deletePost(moreFor)} />}</AnimatePresence>
    {profileShareOpen && <ShareLinkPopup title="Share profile" name={'@' + profile.username} endpoint={`/api/profiles/public/${encodeURIComponent(profile.username)}/share`} token={token || undefined} onClose={() => setProfileShareOpen(false)} />}
    {unfollowOpen && <ConfirmDialog username={profile.username} onCancel={() => setUnfollowOpen(false)} onConfirm={() => { void follow(); }} />}
    {deletePostFor && <DeleteDialog label={tab === 'reels' || deletePostFor.repostKind === 'reel' ? 'Reel' : 'Post'} onCancel={() => setDeletePostFor(undefined)} onConfirm={() => { void confirmDeletePost(); }} />}
    </main>
  </PullToRefresh>;
}

function ContentError({ message, retry }: { message: string; retry: () => void }) { return <div role="alert" className="profile-empty local-error"><span><Info /></span><h2>This content could not be loaded.</h2><p>{message}</p><button type="button" className="profile-button min-h-11" onClick={retry}><RefreshCw size={15} />Try again</button></div>; }

function ProfileFailure({ kind, retry }: { kind: string; retry: () => void }) {
  const notFound = kind === 'not-found';
  const suspended = kind === 'account-suspended';
  const banned = kind === 'account-banned';
  const unauthorized = kind === 'unauthorized';
  return <main className="profile-page"><div className="profile-state full-page" role="alert">
    <span className="profile-state-code">{notFound ? 'ACCOUNT UNAVAILABLE' : suspended ? 'SUSPENDED' : banned ? 'BANNED' : unauthorized ? 'PRIVATE' : 'PROFILE ERROR'}</span>
    <Info size={28} />
    <h1>{notFound ? 'User not found' : unauthorized ? 'This profile is unavailable' : 'Couldn\'t load this profile'}</h1>
    <p>{notFound ? 'This username does not exist or the account is no longer available.' : suspended ? 'This account has been suspended by VANTA moderation. Its profile is unavailable while the suspension is active.' : banned ? 'This account has been banned from VANTA. Its profile is unavailable.' : unauthorized ? 'Sign in with an account that has permission to view this profile.' : kind}</p>
    {!notFound && <button className="profile-button" onClick={retry}><RefreshCw size={15} />Try again</button>}
  </div></main>;
}

function ConfirmDialog({ username, onCancel, onConfirm }: { username: string; onCancel: () => void; onConfirm: () => void }) {
  return <><button className="dialog-backdrop" aria-label="Cancel unfollow" onClick={onCancel} /><section className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="unfollow-title"><header><h2 id="unfollow-title">Unfollow @{username}?</h2><button className="profile-icon" aria-label="Close" onClick={onCancel}><X size={18} /></button></header><p>Their posts will no longer appear in your following feed.</p><footer><button className="profile-button" onClick={onCancel}>Cancel</button><button className="profile-button danger-action" onClick={onConfirm}>Unfollow</button></footer></section></>;
}

function DeleteDialog({ label, onCancel, onConfirm }: { label: string; onCancel: () => void; onConfirm: () => void }) {
  return <DeleteConfirmDialog title={`Delete this ${label.toLowerCase()}?`} description={`This cannot be undone. The ${label.toLowerCase()} will be removed from your profile.`} confirmLabel={`Delete ${label.toLowerCase()}`} onCancel={onCancel} onConfirm={onConfirm} />;
}
type ProfileReply = { id: string; postId: string; user: { username: string }; content: string };

function ProfileReplies({ owner, token, own }: { owner: string; token: string; own: boolean }) {
  const [mode, setMode] = useState<'save' | 'repost' | null>(null);
  const [rows, setRows] = useState<ProfileReply[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('ready');
  const request = useRef(0);
  const load = async (action: 'save' | 'repost', after?: string) => {
    const current = ++request.current;
    setMode(action);
    if (!after) { setRows([]); setCursor(undefined); }
    setState('loading');
    try {
      const data = await apiGet<{ items: ProfileReply[]; nextCursor?: string }>(
        '/api/feed/profile-replies/' + encodeURIComponent(owner) + '/' + action + (after ? '?cursor=' + encodeURIComponent(after) : ''),
        token, { skipCache: true });
      if (current !== request.current) return;
      setRows(prev => after ? [...prev, ...data.items] : data.items);
      setCursor(data.nextCursor); setState('ready');
    } catch { if (current === request.current) setState('error'); }
  };
  return <section className="px-3 py-2 text-sm" aria-label="Reply collections">
    <div className="flex gap-4">
      {(['repost', 'save'] as const).map(action => (action === 'repost' || own) && <button key={action}
        className="min-h-11 font-semibold aria-expanded:text-theme-accent-warm" aria-expanded={mode === action}
        onClick={() => { if (mode === action) { request.current++; setMode(null); } else void load(action); }}>
        {action === 'save' ? 'Saved replies · Private' : 'Reposted replies'}
      </button>)}
    </div>
    {mode && <>
      {rows.map(row => <Link className="block py-3" key={row.id}
        href={'/post/' + encodeURIComponent(row.postId) + '?reply=' + encodeURIComponent(row.id)}>
        <strong>@{row.user.username}</strong>
        <p className="line-clamp-3 break-words">{row.content || 'View attachment'}</p>
      </Link>)}
      {state === 'loading' ? <p role="status">Loading…</p> :
        state === 'error' || cursor ? <button className="min-h-11 text-theme-accent-warm" onClick={() => void load(mode, cursor)}>{state === 'error' ? 'Retry' : 'Show more'}</button> :
        !rows.length ? <p className="py-3 opacity-70">{mode === 'save' ? 'No saved replies yet.' : 'No reposted replies yet.'}</p> : null}
    </>}
  </section>;
}
