'use client';

import DeleteConfirmDialog from '@/components/ui/DeleteConfirmDialog';

import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Eye, Loader2, MessageCircle, MoreVertical, Repeat, Send, Share2, ThumbsUp, Trash2, X } from 'lucide-react';
import Avatar from '@/components/ui/Avatar';
import VerificationBadge from '@/components/ui/VerificationBadge';
import type { VerificationType } from '@/types/verification';
import { useAuth } from '@/context/AuthContext';
import { apiDelete, apiGet, apiPost } from '@/lib/apiClient';
import { useToast } from '@/components/ui/Toast';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import { openStoryLayer, closeStoryLayer, longPressStartStory, longPressEndStory, resetStoryPlayback, startStoryPlayback, tapZone, storySwipe, storyProgress, storyAge, type StoryPlaybackSnapshot } from '@/lib/storyPlayback';
import { renderTextWithLinks } from '@/lib/linkify';
import { cn } from '@/lib/utils';
import { isConstrainedNetwork } from '@/lib/networkBudget';
import StoryTextCanvas from '@/components/story/StoryTextCanvas';
import FeedPostShareSheet from '@/components/social/FeedPostShareSheet';
import { openHomeProfilePostShare as openStatusDeviceShare } from '@/lib/homeProfilePostShare';

type ViewerUser = { id: string; username: string; fullName?: string; avatar?: string; verified?: boolean; verificationType?: VerificationType | null };
type Story = { id: string; userId: string; createdAt?: string; mediaUrl: string; mediaType?: string; caption?: string; textStyle?: string | null; views?: number; viewed?: boolean; duration?: number; likeCount?: number; reshareCount?: number; commentCount?: number; likedByMe?: boolean; resharedFromUsername?: string; user?: ViewerUser; author?: ViewerUser };
type StoryGroup = { user: ViewerUser; stories: Story[]; hasUnviewed: boolean };
type Viewer = { id: string; viewedAt: string; user: ViewerUser };
type StoryComment = { id: string; content: string; createdAt: string; user: ViewerUser };

const compact = (value = 0) => value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M` : value >= 1_000 ? `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}K` : String(value);
const DEFAULT_DURATION = 5000;

function StoryPostingTime({ createdAt }: { createdAt?: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);
  const label = storyAge(createdAt, now);
  if (!label || !createdAt) return null;
  const posted = Date.parse(createdAt);
  return <time dateTime={createdAt} title={new Date(posted).toLocaleString()} className="block max-w-[190px] truncate text-[11px] text-white/80">{label}</time>;
}

/**
 * Group stories by USER/OWNER — one tray entry per user regardless of how many
 * stories they posted. The viewer then walks the flat, user-ordered sequence so
 * a user's stories play automatically, one after the other, before advancing to
 * the next user's stories.
 */
function buildStoryGroups(raw: any[]): StoryGroup[] {
  const groups: StoryGroup[] = [];
  const byUser = new Map<string, StoryGroup>();
  for (const entry of raw || []) {
    if (Array.isArray(entry?.stories)) {
      const user: ViewerUser = entry.user || entry.author || {};
      const id = user.id || entry.userId || entry.ownerId;
      const key = String(id || JSON.stringify(user));
      let group = byUser.get(key);
      if (!group) { group = { user, stories: [], hasUnviewed: Boolean(entry.hasUnviewed) }; byUser.set(key, group); groups.push(group); }
      for (const story of entry.stories || []) {
        group.stories.push(story);
        if (story && !story.viewed) group.hasUnviewed = true;
      }
    } else if (entry?.id && (entry.mediaUrl || entry.mediaType === 'TEXT')) {
      const user: ViewerUser = entry.user || entry.author || {};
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

export default function StoryViewerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: routeId } = use(params);
  const { token, user } = useAuth();
  const router = useRouter();
  const userId = useMemo(() => decodeURIComponent(routeId).trim(), [routeId]);

  const [groups, setGroups] = useState<StoryGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [mediaAttempt, setMediaAttempt] = useState(0);
  const [readyMedia, setReadyMedia] = useState('');
  const [failedMedia, setFailedMedia] = useState('');
  const [videoProgress, setVideoProgress] = useState(0);
  const pointerStart = useRef<{ x: number; y: number } | null>(null);
  const [viewersLoading, setViewersLoading] = useState(false);
  const [viewersError, setViewersError] = useState(false);
  const viewersRequest = useRef(0);
  const [position, setPosition] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const [tick, setTick] = useState(0);
  const [viewers, setViewers] = useState<Viewer[] | null>(null);
  const viewedRef = useRef<Set<string>>(new Set());
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const requestedFromRef = useRef<string | null>(null);
  // Story actions — Like / Comment / Reshare. Likes and comments are persisted
  // through the story API; each story payload carries likeCount / reshareCount /
  // commentCount / likedByMe so the owner sees real engagement numbers.
  const [shareOpen, setShareOpen] = useState(false);
  const shareBusyRef = useRef(false);
  const shareGenerationRef = useRef(0);
  const [shareFeedback, setShareFeedback] = useState<{ text: string; error: boolean; storyId: string } | null>(null);
  const [storyMenuOpen, setStoryMenuOpen] = useState(false);
  const [reshareOpen, setReshareOpen] = useState(false);
  const [reshareText, setReshareText] = useState('');
  const [reshareSending, setReshareSending] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState<StoryComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentSending, setCommentSending] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replySending, setReplySending] = useState(false);
  // Own-story deletion + comment deletion. Deletion removes the story/comment on
  // the server and then pops it out of the local viewer state.
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteSending, setDeleteSending] = useState(false);
  const [deleteCommentFor, setDeleteCommentFor] = useState<StoryComment | null>(null);
  const [deleteCommentSending, setDeleteCommentSending] = useState(false);
  // Where to resume an IMAGE story's progress after the comment/reply composer
  // pauses it — keeps the "resume from where it stopped" behavior smooth.
  const resumeOffsetRef = useRef(0);
  // Centralized playback state machine (#11): every control (tap nav, long press,
  // reshare/comment/reply/share/delete overlays) drives this single state instead
  // of fighting over separate pause flags. Only one controller owns the active
  // story's progress.
  const [playbackState, setPlaybackState] = useState<'playing' | 'paused' | 'interaction'>('playing');
  const interactionLayersRef = useRef<Set<string>>(new Set());
  const longPressRef = useRef(false);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tapSuppressedRef = useRef(false);
  const playbackSnapshotRef = useRef<StoryPlaybackSnapshot>(startStoryPlayback());
  const toast = useToast();

  // Read the ?start=<storyId> hint once on mount (client side, avoids SSR params).
  useEffect(() => {
    try {
      const paramsObj = new URLSearchParams(window.location.search);
      requestedFromRef.current = paramsObj.get('start');
    } catch { /* ignore */ }
  }, []);
const flat = useMemo(
    () => groups.flatMap(group => group.stories.map(story => ({ group, story }))),
    [groups]
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(false);
    void apiGet<any>('/api/stories', token || undefined, { skipCache: true })
      .then(raw => { if (active) setGroups(buildStoryGroups(Array.isArray(raw) ? raw : raw?.stories ?? raw?.data ?? [])); })
      .catch(() => { if (active) setLoadError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, userId, loadAttempt]);

  // Choose the starting story: the one the tray asked for (opener), otherwise the
  // first unviewed story of the requested user, otherwise their newest story.
  useEffect(() => {
    if (loading || flat.length === 0 || position !== null) return;
    const requested = requestedFromRef.current;
    let index = -1;
    if (requested) index = flat.findIndex(item => item.story.id === requested);
    if (index < 0) index = flat.findIndex(item => item.group.user.id === userId && !item.story.viewed);
    if (index < 0) index = flat.findIndex(item => item.group.user.id === userId);
    if (index < 0) index = flat.findIndex(item => !item.story.viewed);
    setPosition(index < 0 ? 0 : index);
  }, [flat, loading, position, userId]);

  const current = position !== null && flat[position] ? flat[position] : null;
  const currentStoryId = current?.story.id;
  useEffect(() => {
    shareGenerationRef.current += 1;
    shareBusyRef.current = false;
    setShareFeedback(null);
    return () => { shareGenerationRef.current += 1; };
  }, [currentStoryId]);
  useEffect(() => {
    if (!shareFeedback) return;
    const timer = window.setTimeout(() => setShareFeedback(null), 2200);
    return () => window.clearTimeout(timer);
  }, [shareFeedback]);
  const mediaKey = `${currentStoryId ?? ''}:${mediaAttempt}`;
  const mediaReady = current?.story.mediaType?.toUpperCase() === 'TEXT' || readyMedia === mediaKey;
  const mediaFailed = failedMedia === mediaKey;
  const storyDuration = Number(current?.story.duration) > 0 ? Number(current?.story.duration) : DEFAULT_DURATION;
  const currentMediaType = current?.story.mediaType?.toUpperCase();
  const closeViewer = useCallback(() => {
    if (new URLSearchParams(window.location.search).get('from') === 'home') router.back();
    else router.replace('/home');
  }, [router]);
  useEffect(() => { setVideoProgress(0); }, [mediaKey]);
  const nextStory = position === null ? undefined : flat[position + 1]?.story;
  const nextMedia = nextStory?.mediaUrl;
  const nextType = nextStory?.mediaType?.toUpperCase();
  useEffect(() => {
    if (!nextMedia || nextType === 'TEXT' || !navigator.onLine || isConstrainedNetwork((navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection)) return;
    if (nextType === 'VIDEO') return;
    const image = new Image();
    image.src = resolveMediaUrl(nextMedia);
  }, [nextMedia, nextType]);
  const currentGroup = current?.group;
  const groupIndex = currentGroup ? groups.findIndex(group => group.user.id === currentGroup.user.id) : -1;
  const groupStories = groupIndex >= 0 ? groups[groupIndex].stories : [];
  const storyIndexInGroup = current && groupStories ? groupStories.findIndex(item => item.id === current.story.id) : -1;
  const isOwner = Boolean(current && user && current.story.userId === user.id);

  const advance = useCallback(() => {
    resumeOffsetRef.current = 0;
    playbackSnapshotRef.current = resetStoryPlayback();
    interactionLayersRef.current.clear();
    longPressRef.current = false;
    if (longPressTimerRef.current) { clearTimeout(longPressTimerRef.current); longPressTimerRef.current = null; }
    setPlaybackState('playing');
    setPosition(prev => {
      if (prev === null) return prev;
      if (prev + 1 >= flat.length) {
        closeViewer();
        return prev;
      }
      setTick(0);
      setPaused(false);
      return prev + 1;
    });
  }, [flat.length, closeViewer]);

  const retreat = useCallback(() => {
    resumeOffsetRef.current = 0;
    playbackSnapshotRef.current = resetStoryPlayback();
    interactionLayersRef.current.clear();
    longPressRef.current = false;
    if (longPressTimerRef.current) { clearTimeout(longPressTimerRef.current); longPressTimerRef.current = null; }
    setPlaybackState('playing');
    setPosition(prev => (prev === null || prev <= 0 ? prev : prev - 1));
    setTick(0);
    setPaused(false);
  }, []);

  // Mark each story viewed as it becomes the current story (once per session).
  useEffect(() => {
    if (!token || !current || !mediaReady || mediaFailed || viewedRef.current.has(current.story.id)) return;
    viewedRef.current.add(current.story.id);
    const storyId = current.story.id;
    void apiPost<{ views: number }>(`/api/stories/${encodeURIComponent(storyId)}/view`, {}, token)
      .then(result => setGroups(groups => groups.map(group => ({
        ...group,
        stories: group.stories.map(story => story.id === storyId ? { ...story, viewed: true, views: result?.views ?? story.views } : story),
      }))))
      .catch(() => undefined);
  }, [current, token, mediaReady, mediaFailed]);

  // Automatic progression for IMAGE stories. When the story resumes after the
  // comment/reply composer paused it, the timer seeds from the saved offset so
  // playback continues from where it stopped instead of restarting.
  useEffect(() => {
    if (paused || !currentStoryId || !mediaReady || mediaFailed || currentMediaType === 'VIDEO') return;
    const duration = storyDuration;
    const seed = Math.min(Math.max(0, resumeOffsetRef.current), duration);
    resumeOffsetRef.current = 0;
    const startedAt = Date.now() - seed;
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      setTick(elapsed);
      if (elapsed >= duration) {
        window.clearInterval(timer);
        advance();
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [advance, currentStoryId, currentMediaType, mediaReady, mediaFailed, storyDuration, paused]);

  // Pause the current story — used automatically when the comment/reply composer
  // opens. Videos stop in-place; image stories remember their elapsed progress.
  const applyPauseEffects = () => {
    if (!current) return;
    const media = videoRef.current;
    if (media && !media.paused) media.pause();
    if (!isVideo) {
      const duration = Number(current.story.duration) > 0 ? Number(current.story.duration) : DEFAULT_DURATION;
      resumeOffsetRef.current = Math.min(Math.max(0, tick), duration);
    }
    setPaused(true);
  };

  const commitPlaybackSnapshot = (next: StoryPlaybackSnapshot) => {
    playbackSnapshotRef.current = next;
    // Keep the runtime layer set in sync so the video guards below stay correct.
    interactionLayersRef.current = new Set(next.layers);
    setPlaybackState(next.state);
  };

  // Pause because an interaction (modal/action) opened. The story stops progressing
  // and preserves its position until every opened layer is released.
  const pauseStory = (reason: string) => {
    applyPauseEffects();
    commitPlaybackSnapshot(openStoryLayer(playbackSnapshotRef.current, reason));
  };

  const resumeStory = (reason?: string) => {
    let next = playbackSnapshotRef.current;
    if (reason) next = closeStoryLayer(next, reason);
    // Still held open by another overlay, or still being long-pressed -> stay paused.
    if (next.state !== 'playing') { commitPlaybackSnapshot(next); return; }
    commitPlaybackSnapshot(next);
    if (!current) return;
    if (isVideo) {
      const video = videoRef.current;
      if (video && video.paused) void video.play().catch(() => undefined);
    }
    setPaused(false);
  };

  // Long-press anywhere on the story pauses it (WhatsApp-style). Release resumes
  // from exactly where it stopped without restarting the story.
  const LONG_PRESS_MS = 600;
  const handleMediaPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button, input, textarea, a, [role="button"]')) return;
    if (!current || !event.isPrimary) return;
    pointerStart.current = { x: event.clientX, y: event.clientY };
    tapSuppressedRef.current = false;
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressRef.current = false;
    longPressTimerRef.current = setTimeout(() => {
      longPressRef.current = true;
      tapSuppressedRef.current = true;
      applyPauseEffects();
      commitPlaybackSnapshot(longPressStartStory(playbackSnapshotRef.current));
    }, LONG_PRESS_MS);
  };

  const releaseLongPress = () => {
    if (longPressTimerRef.current) { clearTimeout(longPressTimerRef.current); longPressTimerRef.current = null; }
    longPressRef.current = false;
    const next = longPressEndStory(playbackSnapshotRef.current);
    commitPlaybackSnapshot(next);
    // No overlay is holding the story open anymore -> resume from where it paused.
    if (next.state === 'playing' && current) {
      if (isVideo) {
        const video = videoRef.current;
        if (video && video.paused) void video.play().catch(() => undefined);
      }
      setPaused(false);
    }
  };

  const handleMediaPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerStart.current;
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12 && longPressTimerRef.current) { clearTimeout(longPressTimerRef.current); longPressTimerRef.current = null; }
  };

  const handleMediaPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerStart.current;
    pointerStart.current = null;
    const held = longPressRef.current;
    releaseLongPress();
    if (!start || held || !event.isPrimary || interactionLayersRef.current.size) return;
    const gesture = storySwipe(event.clientX - start.x, event.clientY - start.y);
    if (!gesture) return;
    tapSuppressedRef.current = true;
    if (gesture === 'close') { closeViewer(); return; }
    const target = groups[groupIndex + (gesture === 'next-user' ? 1 : -1)];
    if (!target) return;
    const index = flat.findIndex(item => item.group.user.id === target.user.id);
    if (index < 0) return;
    resumeOffsetRef.current = 0;
    playbackSnapshotRef.current = resetStoryPlayback();
    interactionLayersRef.current.clear();
    setPlaybackState('playing');
    setTick(0);
    setPaused(false);
    setPosition(index);
  };

  const handleMediaTap = (event: React.MouseEvent<HTMLDivElement>) => {
    // A finished long-press must not also count as a navigation tap.
    if (tapSuppressedRef.current) { tapSuppressedRef.current = false; return; }
    // Never navigate when a button/control underneath handled the interaction.
    if ((event.target as HTMLElement).closest('button, input, textarea, a, [role="button"]')) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    // Divide the viewing area into left (previous) and right (next) tap zones.
    if (tapZone(rect.width, x) === 'next') advance();
    else retreat();
  };

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      if (videoRef.current) videoRef.current.pause();
    };
  }, []);

  // Keyboard navigation.

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable], button, a') || interactionLayersRef.current.size || storyMenuOpen) return;
      if (event.key === 'ArrowRight') advance();
      else if (event.key === 'ArrowLeft') retreat();
      else if (event.key === 'Escape') closeViewer();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [advance, retreat, closeViewer, storyMenuOpen]);

  const openViewers = async () => {
    if (!token || !current || !isOwner) return;
    const request = ++viewersRequest.current;
    pauseStory('viewers');
    setViewers([]);
    setViewersLoading(true);
    setViewersError(false);
    try {
      const items = await apiGet<Viewer[]>(`/api/stories/${current.story.id}/viewers`, token, { skipCache: true });
      if (request === viewersRequest.current) setViewers(items);
    } catch { if (request === viewersRequest.current) setViewersError(true); }
    finally { if (request === viewersRequest.current) setViewersLoading(false); }
  };

  if (loading) return <main role="status" aria-label="Loading story" aria-busy="true" className="grid min-h-[100dvh] place-items-center bg-[#050505] text-white"><Loader2 className="animate-spin text-white/50"/></main>;

  if (loadError) {
    return (
      <main className="grid min-h-[100dvh] place-items-center bg-[#050505] px-6 text-center text-white">
        <div>
          <h1 role="alert" className="text-xl font-semibold">Story unavailable</h1>
          <p className="mt-2 text-sm text-white/50">It may have expired, or your connection may have been interrupted.</p>
          <button type="button" onClick={() => setLoadAttempt(attempt => attempt + 1)} className="mt-5 min-h-11 rounded-xl bg-theme-accent-base px-5 text-sm font-semibold text-black">Try again</button>
          <Link href="/home" onClick={event => { event.preventDefault(); closeViewer(); }} className="mt-5 inline-flex min-h-11 items-center rounded-xl bg-white px-5 text-sm font-semibold text-black">Back home</Link>
        </div>
      </main>
    );
  }

  if (!current) {
    return (
      <main className="grid min-h-[100dvh] place-items-center bg-[#050505] px-6 text-center text-white">
        <div>
          <h1 className="text-xl font-semibold">No stories to show</h1>
          <p className="mt-2 text-sm text-white/50">This user has no active stories right now.</p>
          <Link href="/home" onClick={event => { event.preventDefault(); closeViewer(); }} className="mt-5 inline-flex min-h-11 items-center rounded-xl bg-white px-5 text-sm font-semibold text-black">Back home</Link>
        </div>
      </main>
    );
  }
const creator = current.group.user || {};
  const isVideo = current.story.mediaType?.toUpperCase() === 'VIDEO';
  const isText = current.story.mediaType?.toUpperCase() === 'TEXT';

// ─── Story actions: Like / Comment / Reshare ───────────────────────────
  const toggleLike = async () => {
    if (!current || !token || isOwner) return;
    const storyId = current.story.id;
    const liked = Boolean(current.story.likedByMe);
    // Optimistic update so the rail responds instantly.
    setGroups(groups => groups.map(group => ({
      ...group,
      stories: group.stories.map(story => story.id === storyId ? {
        ...story,
        likedByMe: !liked,
        likeCount: Math.max(0, (story.likeCount || 0) + (liked ? -1 : 1)),
      } : story),
    })));
    try {
      const result = liked
        ? await apiDelete<{ liked: boolean; likeCount: number }>(`/api/stories/${encodeURIComponent(storyId)}/like`, token)
        : await apiPost<{ liked: boolean; likeCount: number }>(`/api/stories/${encodeURIComponent(storyId)}/like`, {}, token);
      setGroups(groups => groups.map(group => ({
        ...group,
        stories: group.stories.map(story => story.id === storyId ? {
          ...story,
          likedByMe: result?.liked ?? !liked,
          likeCount: result?.likeCount ?? story.likeCount,
        } : story),
      })));
    } catch (reason: any) {
      // Roll back the optimistic update.
      setGroups(groups => groups.map(group => ({
        ...group,
        stories: group.stories.map(story => story.id === storyId ? {
          ...story,
          likedByMe: liked,
          likeCount: story.likeCount,
        } : story),
      })));
      toast.error('Could not update like', reason?.message);
    }
  };

  // Status comments behave like private story replies. Starting the conversation
  // through the existing messages API preserves the recipient's message privacy rules.
  const openComments = () => {
    if (!current || !token || isOwner) return;
    setReplyText('');
    setReplyOpen(true);
    pauseStory('reply');
  };

  const deleteStoryComment = async (comment: StoryComment) => {
    if (!current || !token || !comment?.id || deleteCommentSending) return;
    const storyId = current.story.id;
    setDeleteCommentSending(true);
    try {
      const result = await apiDelete<{ deleted: boolean; commentCount: number }>(`/api/stories/${encodeURIComponent(storyId)}/comments/${encodeURIComponent(comment.id)}`, token);
      setComments(items => items.filter(item => item.id !== comment.id));
      setDeleteCommentFor(null);
      if (typeof result?.commentCount === 'number') {
        setGroups(groups => groups.map(group => ({
          ...group,
          stories: group.stories.map(story => story.id === storyId ? { ...story, commentCount: result.commentCount } : story),
        })));
      }
    } catch (reason: any) {
      toast.error('Comment not deleted', reason?.message);
    } finally {
      setDeleteCommentSending(false);
    }
  };

  const sendComment = async () => {
    if (!current || !token || !commentText.trim() || commentSending) return;
    const storyId = current.story.id;
    setCommentSending(true);
    try {
      const comment = await apiPost<StoryComment>(`/api/stories/${encodeURIComponent(storyId)}/comments`, { content: commentText.trim() }, token);
      setComments(prev => [...prev, comment]);
      setCommentText('');
      setGroups(groups => groups.map(group => ({
        ...group,
        stories: group.stories.map(story => story.id === storyId ? { ...story, commentCount: (story.commentCount || 0) + 1 } : story),
      })));
      resumeStory('comments');
    } catch (reason: any) {
      toast.error('Could not add comment', reason?.message);
    } finally {
      setCommentSending(false);
    }
  };

  // Reshare — posts this story directly to MY OWN Status (WhatsApp-style
  // reshare). It never opens a share sheet or a send-to-people menu.
  const sendReshare = async () => {
    if (!current || !token || reshareSending) return;
    const storyId = current.story.id;
    setReshareSending(true);
    try {
      await apiPost(`/api/stories/${encodeURIComponent(storyId)}/reshare`, { caption: reshareText.trim() || undefined }, token);
      setReshareOpen(false);
      resumeStory('reshare');
      setReshareText('');
      toast.success('Reshared to your Story');
    } catch (reason: any) {
      toast.error('Could not reshare story', reason?.message);
    } finally {
      setReshareSending(false);
    }
  };

  const storyShareUrl = () => {
    if (typeof window === 'undefined' || !current) return '';
    const ownerId = creator.id || current.story.userId;
    if (!ownerId) return '';
    const storyId = current.story.id;
    return `${window.location.origin}/stories/${encodeURIComponent(ownerId)}?start=${encodeURIComponent(storyId)}`;
  };

  const handleShareAction = async (destination: string) => {
    if (!current || !shareOpen || shareBusyRef.current) return;
    if (!['COPY_LINK', 'NATIVE', 'MESSAGE'].includes(destination)) return;
    const url = storyShareUrl();
    if (!url) return;
    const generation = shareGenerationRef.current;
    const storyId = current.story.id;
    shareBusyRef.current = true;
    setShareFeedback(null);
    setShareOpen(false);
    try {
      if (destination === 'COPY_LINK') {
        await navigator.clipboard.writeText(url);
        if (shareGenerationRef.current === generation) setShareFeedback({ text: 'Story link copied', error: false, storyId });
      } else if (destination === 'NATIVE') {
        await openStatusDeviceShare(url, current.story.caption || `Story by ${creator.fullName || creator.username || 'VANTA'}`);
      } else {
        router.push(`/chat?share=${encodeURIComponent(url)}`);
        return;
      }
    } catch (reason: any) {
      if (shareGenerationRef.current === generation && reason?.name !== 'AbortError') {
        setShareFeedback({ text: destination === 'COPY_LINK' ? 'Could not copy link' : (reason?.message || 'Could not open device sharing'), error: true, storyId });
      }
    } finally {
      if (shareGenerationRef.current === generation) {
        shareBusyRef.current = false;
        resumeStory('share');
      }
    }
  };

  // Reply — sends the story owner a private direct message via the existing
  // chat API, tagged with a Story reference so the inbox shows it as a story
  // reply (and never as a public comment under the story).
  const sendStoryReply = async () => {
    if (!token || !current || !replyText.trim() || replySending) return;
    const ownerId = creator.id || current.story.userId;
    if (!ownerId) return;
    setReplySending(true);
    try {
      const result = await apiPost<{ conversation?: { id: string } }>(`/api/messages/start`, { participantIds: [ownerId], type: 'DIRECT' }, token);
      const conversationId = result?.conversation?.id;
      if (!conversationId) throw new Error('Could not open a conversation with the story owner.');
      await apiPost(`/api/messages/send`, {
        conversationId,
        content: replyText.trim(),
        type: 'TEXT',
        storyReply: {
          storyId: current.story.id,
          mediaUrl: current.story.mediaType?.toUpperCase() === 'TEXT' ? undefined : current.story.mediaUrl,
          caption: current.story.caption,
          author: `${creator.fullName || creator.username || 'VANTA'} (@${creator.username || ''})`.trim(),
        },
      }, token);
      setReplyText('');
      setReplyOpen(false);
      resumeStory('reply');
      toast.success('Reply sent');
    } catch (reason: any) {
      toast.error('Reply failed', reason?.message);
    } finally {
      setReplySending(false);
    }
  };
  // Delete the current story (owner only). Confirmed in a dialog, then removed
  // from the viewer immediately after the server confirms — no page refresh.
  const confirmDeleteStory = async () => {
    if (!token || !current || deleteSending) return;
    const storyId = current.story.id;
    const deletedAt = position ?? 0;
    setDeleteSending(true);
    try {
      await apiDelete(`/api/stories/${encodeURIComponent(storyId)}`, token);
      setDeleteConfirmOpen(false);
      resumeStory('delete');
      interactionLayersRef.current.clear();
      playbackSnapshotRef.current = resetStoryPlayback();
      setPlaybackState('playing');
      const nextGroups = groups
        .map(group => ({ ...group, stories: group.stories.filter(story => story.id !== storyId) }))
        .filter(group => group.stories.length > 0);
      const remaining = nextGroups.flatMap(group => group.stories);
      if (remaining.length === 0) {
        closeViewer();
        return;
      }
      setGroups(nextGroups);
      resumeOffsetRef.current = 0;
      setTick(0);
      setPaused(false);
      setCommentsOpen(false);
      setReplyOpen(false);
      setPosition(Math.min(deletedAt, remaining.length - 1));
      toast.success('Story deleted');
    } catch (reason: any) {
      toast.error('Story not deleted', reason?.message);
    } finally {
      setDeleteSending(false);
    }
  };

  return (
    <main data-dark-surface className="relative h-[100dvh] overflow-hidden bg-[#050505] text-white">
      {isText && /^VANTA \/(?:reels|post)\/[a-zA-Z0-9_-]+$/.test(current.story.caption || '') &&
        <button className="absolute bottom-32 left-1/2 z-30 -translate-x-1/2 rounded-full bg-white px-5 py-3 text-sm font-semibold text-black"
          onClick={() => router.push(String(current.story.caption).slice(6))}>Open {current.story.caption?.startsWith('VANTA /reels/') ? 'reel' : 'post'}</button>}
      {/* Media */}
      <div className="absolute inset-0 grid touch-none place-items-center bg-black" onClick={handleMediaTap} onPointerDown={handleMediaPointerDown} onPointerMove={handleMediaPointerMove} onPointerUp={handleMediaPointerUp} onPointerCancel={() => { pointerStart.current = null; releaseLongPress(); }} onPointerLeave={() => { pointerStart.current = null; releaseLongPress(); }} onContextMenu={event => { if (event.button === 2 && !isOwner) event.preventDefault(); }} role="presentation">
        {isText ? (
          <StoryTextCanvas caption={/^VANTA \/(?:reels|post)\/[a-zA-Z0-9_-]+$/.test(current.story.caption || '') ? (current.story.caption?.startsWith('VANTA /reels/') ? 'Watch this reel' : 'Read this post') : current.story.caption} styleJson={current.story.textStyle} className="h-full w-full" />
        ) : isVideo ? (
          // eslint-disable-next-line jsx-a11y/media-has-caption
          <video
            key={mediaKey}
            ref={videoRef}
            src={resolveMediaUrl(current.story.mediaUrl)}
            autoPlay
            playsInline
            preload="auto"
            className="max-h-full w-full object-contain"
            onEnded={advance}
            onCanPlay={() => setReadyMedia(mediaKey)}
            onError={() => setFailedMedia(mediaKey)}
            onTimeUpdate={event => setVideoProgress(storyProgress(event.currentTarget.currentTime, event.currentTarget.duration))}
            onPlay={() => { if (!longPressRef.current && interactionLayersRef.current.size === 0) { setPaused(false); setReadyMedia(mediaKey); } else videoRef.current?.pause(); }}
            onPause={() => { if (!longPressRef.current && interactionLayersRef.current.size === 0) setPaused(true); }}
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={mediaKey}
            src={resolveMediaUrl(current.story.mediaUrl)}
            alt={current.story.caption || 'VANTA Story'}
            onLoad={() => setReadyMedia(mediaKey)}
            onError={() => setFailedMedia(mediaKey)}
            className="max-h-full w-full object-contain"
          />
        )}
        {mediaFailed ? <div role="alert" className="absolute inset-0 grid place-content-center gap-3 bg-black/90 p-6 text-center"><p>Couldn't load this Status.</p><button type="button" onClick={() => { setMediaAttempt(attempt => attempt + 1); setPaused(false); }} className="min-h-11 rounded-xl bg-theme-accent-base px-5 font-semibold text-black">Retry media</button><button type="button" onClick={advance} className="min-h-11 text-white/80">Skip</button></div> : !mediaReady && <div role="status" aria-label="Loading status media" className="pointer-events-none absolute inset-0 grid place-items-center"><Loader2 className="animate-spin text-white/80" /></div>}
      </div>

      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/70 via-transparent to-black/75" />

      {/* Progress segments (one per story from the current user) */}
      <div className="absolute inset-x-0 top-0 z-30 flex gap-[3px] px-2 pt-[max(0.7rem,var(--vanta-edge-safe-top,env(safe-area-inset-top)))]">
        {groupStories.map((story, segmentIndex) => {
          const isCurrentSegment = storyIndexInGroup === segmentIndex;
          const isDone = isCurrentSegment ? false : (segmentIndex < storyIndexInGroup || story.viewed);
          const ratio = isCurrentSegment
            ? isVideo
              ? videoProgress
              : storyProgress(tick, storyDuration)
            : 0;
          return (
            <div key={story.id} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/15 shadow-[0_1px_3px_rgba(0,0,0,0.45)]">
              <div
                className={cn(
                  'h-full rounded-full transition-[width] duration-100 ease-linear',
                  isCurrentSegment ? 'bg-[linear-gradient(90deg,rgb(var(--theme-accent-bright-rgb)),rgb(var(--theme-accent-base-rgb)))]' : 'bg-white'
                )}
                style={{ width: `${Math.round((isDone ? 1 : ratio) * 100)}%` }}
              />
            </div>
          );
        })}
      </div>

      {/* Header */}
      <header className="absolute inset-x-0 top-0 z-20 flex items-center gap-3 px-4 pb-4 pt-[max(1.25rem,calc(var(--vanta-edge-safe-top,env(safe-area-inset-top))+1.25rem))]">
        <button type="button" onClick={() => creator.username && router.push(`/profile/${creator.username}`)} aria-label="Open profile" className="flex min-w-0 items-center gap-3 text-left">
          <span className="relative">
            <Avatar userId={creator.id} name={creator.fullName || creator.username} src={creator.avatar} alt={creator.username || 'Story owner'} size="sm" />
            {current.story && !current.story.viewed && (
              <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#050505] bg-theme-accent-base" aria-hidden="true" />
            )}
          </span>
          <span className="min-w-0">
            <span className="flex items-center gap-1.5"><b className="truncate text-sm text-white">{creator.fullName || creator.username || 'VANTA'}</b>{creator.verified && creator.verificationType && <VerificationBadge verified type={creator.verificationType} size="xs" />}</span>
            <StoryPostingTime key={current.story.id} createdAt={current.story.createdAt} />
          </span>
        </button>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {isOwner && (
            <button type="button" onClick={() => void openViewers()} className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-white/10 bg-black/40 px-3 text-[11px] font-medium text-theme-accent-bright backdrop-blur transition hover:bg-black/60" aria-label="Open Story viewers">
              <Eye size={14}/>{compact(current.story.views || 0)}
            </button>
          )}
          <div className="relative">
            <button type="button" onClick={() => { if (storyMenuOpen) { setStoryMenuOpen(false); resumeStory('menu'); } else { pauseStory('menu'); setStoryMenuOpen(true); } }} aria-label="Story options" aria-expanded={storyMenuOpen} className="grid h-10 w-10 place-items-center rounded-full border border-white/10 bg-black/40 text-white/85 backdrop-blur transition hover:bg-black/60">
              <MoreVertical size={18}/>
            </button>
            {storyMenuOpen && (
              <>
                <button type="button" aria-label="Close story options" className="fixed inset-0 z-30 cursor-default" onClick={() => { setStoryMenuOpen(false); resumeStory('menu'); }} />
                <div data-vanta-origin-menu className="absolute right-0 top-12 z-40 min-w-44 overflow-hidden rounded-xl border border-white/[0.08] bg-[#1F2630] p-1.5 shadow-[0_16px_48px_rgba(0,0,0,.55)]">
                  <button type="button" onClick={() => { pauseStory('share'); setStoryMenuOpen(false); resumeStory('menu'); setShareOpen(true); }} className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-white/90 transition hover:bg-white/[0.06]">
                    <Share2 size={15}/> Share
                  </button>
                  {isOwner && (
                    <button type="button" onClick={() => { pauseStory('delete'); setStoryMenuOpen(false); resumeStory('menu'); setDeleteConfirmOpen(true); }} className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-red-300 transition hover:bg-white/[0.06]">
                      <Trash2 size={15}/> Delete
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
          <button type="button" onClick={closeViewer} aria-label="Close Status" className="grid h-11 w-11 place-items-center rounded-full bg-black/40 text-white"><X size={20}/></button>
        </div>
      </header>
{/* Caption (media stories — TEXT stories render inside their own canvas) */}
      {!isText && (
        <div className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/75 via-black/35 to-transparent px-4 pb-[max(6.5rem,calc(var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom))+6.5rem))] pr-28 pt-12">
          {current.story.resharedFromUsername && (
            <p className="mb-2 flex items-center gap-1.5 text-xs text-white/70">
              <Repeat size={13}/> Reshared from @{current.story.resharedFromUsername}
            </p>
          )}
          {current.story.caption && <p className="max-w-lg text-sm leading-6 text-white/95">{current.story.caption}</p>}
        </div>
      )}

{/* Story actions — owner sees engagement stats; viewers see Like → Comment → Reshare */}
      {/* Status actions: only Like, Comment and Reshare. Engagement counts are owner-only. */}
      <div className="absolute bottom-0 right-0 z-10 flex flex-col items-center gap-3 p-3 pb-[max(1.15rem,var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom)))]">
        <div className="flex flex-col items-center gap-4">
          {isOwner ? (
            <>
              <span className="flex min-w-10 flex-col items-center gap-1 text-[11px] font-semibold tabular-nums text-white/90" title="Likes">
                <ThumbsUp size={23} strokeWidth={2.2} className="text-theme-accent-base" aria-hidden="true" />
                <span>{compact(current.story.likeCount || 0)}</span>
              </span>
              <span className="flex min-w-10 flex-col items-center gap-1 text-[11px] font-semibold tabular-nums text-white/90" title="Comments">
                <MessageCircle size={23} strokeWidth={2.2} className="text-theme-accent-base" aria-hidden="true" />
                <span>{compact(current.story.commentCount || 0)}</span>
              </span>
              <span className="flex min-w-10 flex-col items-center gap-1 text-[11px] font-semibold tabular-nums text-white/90" title="Reshares">
                <Repeat size={23} strokeWidth={2.2} className="text-theme-accent-base" aria-hidden="true" />
                <span>{compact(current.story.reshareCount || 0)}</span>
              </span>
            </>
          ) : (
            <>
              <button type="button" onClick={() => void toggleLike()} aria-label={current.story.likedByMe ? 'Unlike status' : 'Like status'} aria-pressed={Boolean(current.story.likedByMe)} title={current.story.likedByMe ? 'Unlike' : 'Like'} className="grid h-11 w-11 place-items-center text-white/80 drop-shadow-[0_1px_3px_rgba(0,0,0,0.6)] transition active:scale-90 hover:text-white">
                <ThumbsUp size={24} strokeWidth={2} className={current.story.likedByMe ? 'fill-current text-theme-accent-base' : 'text-[#8a8a8a]'} />
              </button>
              <button type="button" onClick={openComments} aria-label="Send private reply to status" title="Private reply" className="grid h-11 w-11 place-items-center text-white/80 drop-shadow-[0_1px_3px_rgba(0,0,0,0.6)] transition active:scale-90 hover:text-white">
                <MessageCircle size={23} strokeWidth={2} />
              </button>
              <button type="button" onClick={() => { pauseStory('reshare'); setReshareOpen(true); }} aria-label="Reshare status to your Status" title="Reshare" className="grid h-11 w-11 place-items-center text-white/80 drop-shadow-[0_1px_3px_rgba(0,0,0,0.6)] transition active:scale-90 hover:text-white">
                <Repeat size={23} strokeWidth={2} />
              </button>
            </>
          )}
        </div>
      </div>
      {!isOwner && token && <div className="absolute inset-x-3 bottom-[max(1rem,var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom)))] z-10 mr-16">
        <button type="button" onClick={openComments} aria-label="Write a private Status reply" className="flex min-h-11 w-full items-center justify-between gap-2 rounded-full bg-black/65 px-4 text-left text-sm text-white/90 backdrop-blur"><span>Reply privately…</span><Send size={17} className="shrink-0 text-theme-accent-bright"/></button>
      </div>}
      {/* Viewers list (own stories only) */}
      {viewers && (
        <>
          <button type="button" onClick={() => { viewersRequest.current += 1; setViewers(null); resumeStory('viewers'); }} aria-label="Close viewers" className="fixed inset-0 z-40 bg-black/65 backdrop-blur-sm"/>
          <section role="dialog" aria-modal="true" aria-label="Story viewers" className="fixed inset-x-0 bottom-[var(--vanta-kb,0px)] z-50 mx-auto flex max-h-[72dvh] w-full max-w-md flex-col rounded-t-2xl border border-white/[0.08] bg-[#1F2630] pb-[var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom))] shadow-2xl">
            <header className="flex min-h-16 items-center justify-between border-b border-white/[.08] px-5">
              <div><h2 className="font-semibold">Story viewers</h2><p className="text-xs text-[#c8c8cc]/55">{viewersLoading ? 'Loading viewers…' : viewersError ? 'Viewers unavailable' : `${viewers.length} unique views`}</p></div>
              <button type="button" onClick={() => { viewersRequest.current += 1; setViewers(null); resumeStory('viewers'); }} className="grid h-11 w-11 place-items-center rounded-full text-[#c8c8cc]" aria-label="Close"><X size={20}/></button>
            </header>
            <div className="overflow-y-auto px-5">
              {viewersLoading ? <p role="status" className="py-10 text-center text-sm">Loading viewers…</p> : viewersError ? <button type="button" onClick={() => void openViewers()} className="my-5 min-h-11 w-full text-theme-accent-bright">Couldn't load viewers. Retry</button> : viewers.length ? viewers.map(viewer => (
                <article key={viewer.id} className="flex items-center gap-3 border-b border-white/[.06] py-3">
                  <Avatar userId={viewer.user.id} name={viewer.user.fullName || viewer.user.username} src={viewer.user.avatar} alt={viewer.user.username} size="md"/>
                  <div className="min-w-0 flex-1"><b className="block truncate text-sm">{viewer.user.fullName || viewer.user.username}</b><p className="truncate text-xs text-[#c8c8cc]/55">@{viewer.user.username}</p></div>
                  <time className="text-[11px] text-[#c8c8cc]/45">{new Date(viewer.viewedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time>
                </article>
              )) : <p className="py-10 text-center text-sm text-[#c8c8cc]/50">No viewers yet.</p>}
            </div>
          </section>
        </>
      )}
{shareFeedback?.storyId === currentStoryId && shareFeedback && <div role={shareFeedback.error ? 'alert' : 'status'} className="pointer-events-none absolute inset-x-4 bottom-[max(5rem,calc(var(--vanta-edge-safe-bottom,0px)+5rem))] z-[85] mx-auto w-fit max-w-[calc(100%-2rem)] rounded-xl bg-black/90 px-4 py-2.5 text-center text-sm font-medium text-white">{shareFeedback.text}</div>}
{shareOpen && <FeedPostShareSheet title="Share story" close={() => { setShareOpen(false); resumeStory('share'); }} share={destination => void handleShareAction(destination)} />}

      {/* Reshare composer — posts this story to MY OWN Status (WhatsApp-style
          status reshare). It never opens a share sheet or a send-to-people menu. */}
      {reshareOpen && current && (
        <>
          <button type="button" onClick={() => { setReshareOpen(false); resumeStory('reshare'); }} aria-label="Close reshare composer" className="fixed inset-0 z-40 bg-black/65 backdrop-blur-sm" />
          <section role="dialog" aria-modal="true" aria-label="Reshare to your Story" className="fixed inset-x-0 bottom-[var(--vanta-kb,0px)] z-50 mx-auto w-full max-w-md rounded-t-2xl border border-white/[0.08] bg-[#1F2630] p-4 pb-[var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom))] shadow-2xl">
            <header className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="font-semibold">Reshare to your Story</h2>
                <p className="text-xs text-[#c8c8cc]/55">Will appear on your Status for 24 hours</p>
              </div>
              <button type="button" onClick={() => { setReshareOpen(false); resumeStory('reshare'); }} aria-label="Close" className="grid h-11 w-11 place-items-center rounded-full text-[#c8c8cc]"><X size={20}/></button>
            </header>
            <div className="mb-4 flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-black/25 p-3">
              {isText ? (
                <div className="flex h-20 w-16 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#1a1a1c] to-[#0e0e10] p-2"><span className="line-clamp-4 min-w-0 break-words text-[10px] leading-tight text-white/80">{current.story.caption || 'Text story'}</span></div>
              ) : isVideo ? (
                <video src={resolveMediaUrl(current.story.mediaUrl)} muted playsInline className="h-20 w-16 shrink-0 rounded-xl object-cover" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={resolveMediaUrl(current.story.mediaUrl)} alt="Story preview" className="h-20 w-16 shrink-0 rounded-xl object-cover" />
              )}
              <div className="min-w-0">
                <p className="truncate text-sm text-white/90">Original story by @{current.story.resharedFromUsername || creator.username || 'VANTA'}</p>
                <p className="mt-0.5 flex items-center gap-1 text-xs text-white/40"><Repeat size={12}/> Reposted to your Status</p>
              </div>
            </div>
            <form
              onSubmit={event => { event.preventDefault(); void sendReshare(); }}
              className="flex items-center gap-2"
            >
              <input
                autoFocus
                value={reshareText}
                onChange={event => setReshareText(event.target.value)}
                placeholder="Add a caption…"
                aria-label="Reshare caption"
                maxLength={500}
                className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/25 px-4 py-3 text-sm text-white outline-none focus:border-theme-accent-classic/60"
              />
              <button
                type="submit"
                disabled={reshareSending}
                aria-label="Post reshare"
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-theme-accent-classic text-black transition hover:bg-theme-accent-light disabled:opacity-40"
              >
                {reshareSending ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
              </button>
            </form>
          </section>
        </>
      )}

      {/* Comments sheet — real story comments */}
      {false && commentsOpen && current && (
        <>
          <button type="button" onClick={() => { setCommentsOpen(false); resumeStory('comments'); }} aria-label="Close comments" className="fixed inset-0 z-40 bg-black/65 backdrop-blur-sm" />
          <section role="dialog" aria-modal="true" aria-label="Story comments" className="fixed inset-x-0 bottom-[var(--vanta-kb,0px)] z-50 mx-auto flex max-h-[calc(var(--vanta-vh,100dvh)-8px)] w-full max-w-md flex-col rounded-t-3xl border border-white/10 bg-[#151517] pb-[var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom))]">
            <header className="flex min-h-16 items-center justify-between border-b border-white/[.08] px-5">
              <div>
                <h2 className="font-semibold">Comments</h2>
                <p className="text-xs text-[#c8c8cc]/55">{comments.length} comment{comments.length === 1 ? '' : 's'}</p>
              </div>
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => { setCommentsOpen(false); resumeStory('comments'); }} className="grid h-11 w-11 place-items-center rounded-full text-[#c8c8cc]" aria-label="Close"><X size={20}/></button>
              </div>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-5">
              {commentsLoading ? (
                <div className="grid h-24 place-items-center"><Loader2 className="animate-spin text-white/40"/></div>
              ) : comments.length ? (
                comments.map(comment => (
                  <article key={comment.id} className="flex items-start gap-3 border-b border-white/[.06] py-3">
                    <Avatar userId={comment.user.id} name={comment.user.fullName || comment.user.username} src={comment.user.avatar} alt={comment.user.username} size="sm"/>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm"><b className="mr-1">@{comment.user.username}</b><span className="break-words text-white/90">{renderTextWithLinks(comment.content, 'linkify', { mentions: true, hashtags: true })}</span></p>
                      <time className="text-[11px] text-[#c8c8cc]/45">{new Date(comment.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time>
                    </div>
                    {(comment.user.id === user?.id || isOwner) && (
                      <button type="button" onClick={() => setDeleteCommentFor(comment)} aria-label="Delete comment" className="-mr-1 grid h-8 w-8 shrink-0 place-items-center self-center rounded-lg text-[#c8c8cc]/50 transition hover:bg-white/[0.06] hover:text-white">
                        <Trash2 size={14}/>
                      </button>
                    )}
                  </article>
                ))
              ) : (
                <p className="py-10 text-center text-sm text-[#c8c8cc]/50">No comments yet — be the first.</p>
              )}
            </div>
            {/* Owner cannot comment on their own story — the composer is hidden
                entirely (the backend also rejects self-comments via API). Viewers
                always see the composer. */}
            {!isOwner && (
              <form
                onSubmit={event => { event.preventDefault(); void sendComment(); }}
                className="flex items-center gap-2 border-t border-white/[0.06] px-4 py-3"
              >
                <input
                  value={commentText}
                  onChange={event => setCommentText(event.target.value)}
                  placeholder="Add a comment…"
                  aria-label="Add a comment"
                  maxLength={1000}
                  className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/25 px-4 py-2.5 text-sm text-white outline-none focus:border-theme-accent-classic/60"
                />
                <button
                  type="submit"
                  disabled={!commentText.trim() || commentSending}
                  aria-label="Post comment"
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-theme-accent-classic text-black transition hover:bg-theme-accent-light disabled:opacity-40"
                >
                  {commentSending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                </button>
              </form>
            )}
            {isOwner && (
              <p className="border-t border-white/[0.06] px-4 py-3 text-center text-xs text-white/40">
                You can’t comment on your own story.
              </p>
            )}
          </section>
        </>
      )}

      {/* Reply composer — sends the story owner a direct message */}
      {replyOpen && (
        <>
          <button type="button" onClick={() => { setReplyOpen(false); resumeStory('reply'); }} aria-label="Close reply composer" className="fixed inset-0 z-40 bg-black/65" />
          <section role="dialog" aria-modal="true" aria-label="Reply to story" className="fixed inset-x-0 bottom-[var(--vanta-kb,0px)] z-50 mx-auto w-full max-w-md rounded-t-3xl border border-white/10 bg-[#151517] p-5 pb-[var(--vanta-edge-safe-bottom,env(safe-area-inset-bottom))]">
            <header className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="font-semibold">Reply to @{creator.username || 'story'}</h2>
                <p className="text-xs text-[#c8c8cc]/55">Sent as a direct message to {creator.fullName || creator.username || 'the story owner'}</p>
              </div>
              <button type="button" onClick={() => { setReplyOpen(false); resumeStory('reply'); }} aria-label="Close" className="grid h-11 w-11 place-items-center rounded-full text-[#c8c8cc]"><X size={20}/></button>
            </header>
            <form
              onSubmit={event => { event.preventDefault(); void sendStoryReply(); }}
              className="flex items-center gap-2"
            >
              <input
                autoFocus
                value={replyText}
                onChange={event => setReplyText(event.target.value)}
                placeholder="Reply…"
                aria-label="Reply to story"
                maxLength={2000}
                className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/25 px-4 py-3 text-sm text-white outline-none focus:border-theme-accent-base/60"
              />
              <button
                type="submit"
                disabled={!replyText.trim() || replySending}
                aria-label="Send reply"
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-theme-accent-base/60 bg-theme-accent-base text-black transition hover:bg-theme-accent-light disabled:opacity-30"
              >
                {replySending ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
              </button>
            </form>
          </section>
        </>
      )}

      {deleteCommentFor && <DeleteConfirmDialog title="Delete this comment?" description="This cannot be undone. The comment will be removed permanently." confirmLabel="Delete comment" busy={deleteCommentSending} onCancel={() => { if (!deleteCommentSending) setDeleteCommentFor(null); }} onConfirm={() => void deleteStoryComment(deleteCommentFor)} />}
      {/* Delete story confirmation (owner only) */}
      {deleteConfirmOpen && <DeleteConfirmDialog title="Delete this story?" description="This cannot be undone. The story will be removed from your Status immediately." confirmLabel="Delete story" busy={deleteSending} onCancel={() => { if (!deleteSending) { setDeleteConfirmOpen(false); resumeStory('delete'); } }} onConfirm={() => void confirmDeleteStory()} />}

    </main>
  );
}