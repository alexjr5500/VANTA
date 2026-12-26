'use client';
import IntentPrompt from '@/components/social/IntentPrompt';

import { openHomeProfilePostShare } from '@/lib/homeProfilePostShare';
import PostTimestamp from '@/components/social/PostTimestamp';


import { blockSuspendedAction } from '@/lib/suspensionActions';
import BookmarkIcon from '@/components/ui/BookmarkIcon';

import DeleteConfirmDialog from '@/components/ui/DeleteConfirmDialog';

import { use, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { Repeat2, Heart, Loader2, MessageCircle, MoreHorizontal, RefreshCw, Share2 } from 'lucide-react';
import Avatar from '@/components/ui/Avatar';
import VerificationBadge from '@/components/ui/VerificationBadge';
import type { VerificationType } from '@/types/verification';
import PageHeader from '@/components/ui/PageHeader';
import PostMedia, { PostMediaCarousel, isVideoSource, type PostAttachment } from '@/components/social/PostMedia';
import CommentPanel from '@/components/social/CommentPanel';
import FeedPostMoreSheet from '@/components/social/FeedPostMoreSheet';
import FeedPostShareSheet from '@/components/social/FeedPostShareSheet';
import Skeleton from '@/components/ui/Skeleton';
import { useAuth } from '@/context/AuthContext';
import { canDownloadPostVideo, downloadPostVideo } from '@/lib/postVideoDownload';
import { useToast } from '@/components/ui/Toast';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import { apiDelete, apiGet, apiPost, apiPut } from '@/lib/apiClient';
import { renderTextWithLinks } from '@/lib/linkify';
import QuoteEmbed from '@/components/social/QuoteEmbed';
import { extractQuoteRef } from '@/lib/quotePost';

type Post = {
  id: string; content: string; mediaUrl?: string | null; attachments?: PostAttachment[]; createdAt: string;
  likesCount?: number; commentsCount?: number; shareCount?: number; reposts?: number; savesCount?: number; views?: number;
  isSaved?: boolean; isReposted?: boolean; isLiked?: boolean; liked?: boolean; saved?: boolean; shares?: number; likes?: number; comments?: number;
  hashtags?: string[];
  location?: string;
  taggedPeople?: { id: string; username: string }[];
  author: { id: string; username: string; fullName?: string; avatar?: string; verified?: boolean; verificationType?: VerificationType | null; verificationBadge?: { badgeType?: string | null } | null; following?: boolean; isFollowing?: boolean };
};

const mediaSrc = (value?: string | null) => resolveMediaUrl(value);

/**
 * PostDetailPage
 * --------------
 * A clean, full-width post detail surface modelled on the readability of X
 * (Twitter): no nested cards, no dashboard chrome. The post flows directly
 * from the compact sticky header into the author row, the post body and
 * media, a lightweight engagement toolbar, a compact metadata line, and then
 * straight into the conversation — one continuous scroll.
 *
 * All actions hit the real backend endpoints already used by Home/Profile:
 * like (`POST /api/feed/:id/like`), save (`POST|DELETE /api/feed/:id/save`),
 * share (`POST /api/feed/:id/share` + the shared share sheet), view tracking
 * (`POST /api/feed/:id/views`) and comments via the shared CommentPanel (inline
 * mode) so auth, permissions, replies, likes, edits and realtime are identical
 * to the rest of VANTA.
 */
export default function PostDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: routeId } = use(params);
  const { token, user } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const [post, setPost] = useState<Post | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [openingChat, setOpeningChat] = useState(false);
  const [reposting, setReposting] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [likePulse, setLikePulse] = useState(0);
  const conversationRef = useRef<HTMLDivElement>(null);
  const id = useMemo(() => decodeURIComponent(routeId).trim(), [routeId]);

  // Derived engagement state — declared before event handlers so the toggles
  // can read the current post state safely.
  const liked = Boolean(post?.liked ?? post?.isLiked ?? false);
  const savedState = Boolean(post?.saved ?? false);
  const likeCount = Number(post?.likes ?? post?.likesCount ?? 0);
  const commentCount = Number(post?.comments ?? post?.commentsCount ?? 0);
  const shareCount = Number(post?.shares ?? post?.shareCount ?? 0);
  const messageAuthor = async () => {
    if (!post || openingChat || blockSuspendedAction()) return;
    if (!token) { router.push('/login'); return; }
    setOpeningChat(true);
    try {
      const result = await apiPost<{ conversation?: { id: string }; id?: string }>(
        '/api/messages/start', { participantIds: [post.author.id] }, token);
      const conversationId = result.conversation?.id || result.id;
      if (!conversationId) throw new Error('No conversation returned');
      router.push('/chat?conversation=' + encodeURIComponent(conversationId));
    } catch {
      toast.error('Could not open conversation');
    } finally {
      setOpeningChat(false);
    }
  };

  const toggleRepost = async () => {
    if (!post || reposting || blockSuspendedAction()) return;
    if (!token) { router.push('/login'); return; }
    setReposting(true);
    try {
      const result = await apiPost<{ reposted: boolean; reposts: number }>(
        '/api/feed/' + encodeURIComponent(post.id) + '/repost', {}, token);
      setPost(current => current?.id === post.id
        ? { ...current, isReposted: result.reposted, reposts: result.reposts }
        : current);
      toast.success(result.reposted ? 'Reposted' : 'Repost removed');
    } catch {
      toast.error('Could not update repost');
    } finally {
      setReposting(false);
    }
  };

  const toolClass = (extra?: string) => `flex min-h-11 min-w-10 items-center justify-center gap-1 rounded-full text-white/65 transition hover:bg-white/[0.05] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 active:scale-[0.97] ${extra ?? ''}`;

  useEffect(() => {
    let active = true;
    setLoading(true); setUnavailable(false);
    void apiGet<Post>(`/api/feed/${encodeURIComponent(id)}`, token || undefined, { skipCache: true })
      .then(data => { if (active && data?.id) setPost({ ...data, saved: data.saved ?? data.isSaved }); else if (active) setUnavailable(true); })
      .catch(error => { if (active && error?.statusCode !== 499) setUnavailable(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id, token, retryKey]);

  useEffect(() => {
    if (user?.status === 'SUSPENDED' || !token || !post?.id) return;
    const timer = window.setTimeout(() => {
      void apiPost<{ counted: boolean; views: number }>(`/api/feed/${encodeURIComponent(post.id)}/views`, {}, token)
        .then(result => setPost(current => current?.id === post.id ? { ...current, views: result.views } : current))
        .catch(() => undefined);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [post?.id, token, user?.status]);

  const loadPost = () => setRetryKey(key => key + 1);

  const toggleLike = async () => {
    if (blockSuspendedAction()) return;
    if (!token || !post) return;
    const before = post;
    const nowLiked = Boolean(post.liked ?? post.isLiked);
    const count = Number(post.likes ?? post.likesCount ?? 0);
    setPost({ ...post, isLiked: !nowLiked, liked: !nowLiked, likes: Math.max(0, count + (nowLiked ? -1 : 1)), likesCount: Math.max(0, count + (nowLiked ? -1 : 1)) });
    try { await apiPost(`/api/feed/${post.id}/like`, {}, token); }
    catch { setPost(before); }
  };

  const toggleSave = async () => {
    if (blockSuspendedAction()) return;
    if (!token || !post) return;
    const before = post;
    setPost({ ...post, saved: !savedState, savesCount: Math.max(0, (post.savesCount ?? 0) + (savedState ? -1 : 1)) });
    try {
      if (savedState) await apiDelete(`/api/feed/${post.id}/save`, token);
      else await apiPost(`/api/feed/${post.id}/save`, {}, token);
    } catch { setPost(before); }
  };

  const share = async (destination: string) => {
    if (blockSuspendedAction()) return;
    if (!post || !token) return;
    const url = `${window.location.origin}/post/${encodeURIComponent(post.id)}`;
    try {
      if (destination === 'COPY_LINK') await navigator.clipboard.writeText(url);
      else if (destination === 'NATIVE') await openHomeProfilePostShare(url, post.content);
      else if (destination === 'MESSAGE') router.push(`/chat?share=${encodeURIComponent(url)}`);
      if (destination === 'COPY_LINK') toast.success('Link copied');
      if (destination !== 'MESSAGE') void apiPost(`/api/feed/${post.id}/share`, { destination }, token).catch(() => undefined);
      setShareOpen(false);
    } catch (reason: any) {
      if (reason?.name !== 'AbortError') toast.error('Share failed', reason?.message);
    }
  };

  // Keep the existing "tap the comment action → conversation" behaviour even
  // though comments are now inline, by scrolling the conversation into view
  // right where the composer lives.
  const openComments = () => {
    document.querySelector<HTMLTextAreaElement>('.vanta-post-composer textarea')?.focus({ preventScroll: true });
    conversationRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // After submitting a reply in the focused composer, open the discussion
  // itself instead of dropping the user back at the top of the post.
  useEffect(() => {
    if (!post?.id || typeof window === 'undefined' || window.location.hash !== '#comments') return;
    const frame = window.requestAnimationFrame(() => conversationRef.current?.scrollIntoView({ block: 'start' }));
    return () => window.cancelAnimationFrame(frame);
  }, [post?.id]);

  const confirmDelete = async () => {
    if (blockSuspendedAction()) return;
    if (!token || !post || deleting) return;
    setDeleting(true);
    try {
      await apiDelete(`/api/feed/${post.id}`, token);
      toast.success('Post deleted');
      router.push('/home');
    } catch (reason: any) {
      setDeleting(false);
      setDeleteConfirm(false);
      toast.error('Post not deleted', reason?.message);
    }
  };

  if (loading) {
    return <main data-post-detail className="min-w-0 w-full bg-[var(--background)] text-[var(--text-primary)]">
      <PageHeader
        back={() => { if (typeof window !== 'undefined' && window.history.length > 1) router.back(); else router.push('/home'); }}
        sticky bleed className="h-14 min-h-14 px-4"
        actions={<span className="grid h-10 w-10 place-items-center rounded-lg text-white/25"><MoreHorizontal size={19} /></span>}
      />
      <PostDetailSkeleton />
    </main>;
  }

  if (unavailable || !post) {
    return <main data-post-detail className="min-w-0 w-full bg-[var(--background)] text-[var(--text-primary)]">
      <PageHeader
        back={() => { if (typeof window !== 'undefined' && window.history.length > 1) router.back(); else router.push('/home'); }}
        sticky bleed className="h-14 min-h-14 px-4"
      />
      <PostErrorState onRetry={loadPost} />
    </main>;
  }

  const quote = post.content && typeof window !== 'undefined' ? extractQuoteRef(post.content, window.location.host) : null;
  const visibleText = quote ? quote.rest : post.content;
  const attachments = Array.isArray(post.attachments) ? post.attachments.map((attachment: any) => ({ ...attachment, url: mediaSrc(attachment?.url || attachment?.src || ''), poster: mediaSrc(attachment?.thumbnailUrl || attachment?.poster || attachment?.posterUrl || '') })).filter((attachment) => Boolean(attachment.url)) : [];
  const media = mediaSrc(post.mediaUrl) || attachments[0]?.url;
  const isOwn = post.author.id === user?.id;
  return (
    <main data-post-detail data-post-detail-version="4" className="min-h-full w-full min-w-0 bg-[var(--background)] text-[var(--text-primary)]">
      {token && post.id === id && <IntentPrompt kind="post" name={post.author.username}
        done={{ like: liked, bookmark: savedState, repost: post.isReposted }}
        confirm={async action => {
          if (action === 'reply') { router.replace('/post/' + encodeURIComponent(id) + '/reply'); return; }
          if (action === 'share') { setShareOpen(true); return; }
          if (action !== 'like' && action !== 'repost' && action !== 'bookmark') return;
          const suffix = action === 'bookmark' ? 'save' : action;
          const result = await apiPut<{ liked?: boolean; likeCount?: number; saved?: boolean; reposted?: boolean; reposts?: number }>(
            '/api/feed/' + encodeURIComponent(id) + '/' + suffix, {}, token);
          if (!(action === 'like' ? result.liked : action === 'repost' ? result.reposted : result.saved)) throw new Error('Action unconfirmed');
          setPost(current => current?.id !== id ? current : {
            ...current, ...(action === 'like' ? { liked: true, isLiked: true, likes: result.likeCount ?? likeCount }
              : action === 'repost' ? { isReposted: true, reposts: result.reposts ?? current.reposts } : { saved: true, isSaved: true }),
          });
          toast.success(action === 'like' ? 'Post liked' : action === 'repost' ? 'Post reposted' : 'Post bookmarked');
        }}/>}
      <PageHeader
        title="Post"
        back={() => { if (typeof window !== 'undefined' && window.history.length > 1) router.back(); else router.push('/home'); }}
        sticky
        bleed
        className="h-12 min-h-12 bg-[var(--header-surface)] px-3"
        actions={
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-label="More post options"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-white/65 transition hover:bg-white/[0.06] hover:text-white"
          >
            <MoreHorizontal size={22} />
          </button>
        }
      />

      <div className="mx-auto min-h-[calc(100dvh-3rem)] w-full min-w-0 max-w-[680px]">
        <section className="min-w-0">
          <article className="w-full min-w-0">
            <header className="flex min-w-0 items-center gap-2.5 px-3 py-2">
              <Link
                href={`/profile/${post.author.username}`}
                className="grid shrink-0 place-items-center"
                aria-label={`View ${post.author.username}'s profile`}
              >
                <Avatar
                  userId={post.author.id}
                  name={post.author.fullName || post.author.username}
                  src={post.author.avatar}
                  alt={post.author.username}
                  size="md"
                />
              </Link>
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 flex-nowrap items-center gap-x-1.5">
                  <Link
                    href={`/profile/${post.author.username}`}
                    className="min-w-0 shrink truncate text-sm font-bold text-white hover:underline"
                  >
                    {post.author.fullName || post.author.username}
                  </Link>
                  {post.author.verified && (
                    <VerificationBadge verified type={post.author.verificationType || (post.author.verificationBadge?.badgeType === 'BLUE' ? 'BLUE' : 'GOLD')} size="sm" />
                  )}
                </div>
                <Link href={`/profile/${post.author.username}`} className="block truncate text-xs text-white/60">
                  @{post.author.username}
                </Link>
              </div>
              {!isOwn && (
                <button type="button" onClick={() => void messageAuthor()} disabled={openingChat}
                  className="rounded-full border border-white/25 px-4 py-1.5 text-xs font-semibold text-white hover:border-theme-accent-base disabled:opacity-50">
                  Message
                </button>
              )}
            </header>
            {(visibleText || quote) && (
              <div className="px-3 pb-3 pt-1">
                <p className="whitespace-pre-wrap break-words text-[15px] leading-[1.4] tracking-normal text-[#f0f0f0]">
                  {renderTextWithLinks(visibleText, 'linkify', { mentions: true, hashtags: true })}
                </p>
                {quote && <QuoteEmbed quote={quote.ref} className="mt-2" />}
              </div>
            )}

            {Array.isArray(post.hashtags) && post.hashtags.length > 0 && (
              <p className="px-3 pb-2 text-[12px] font-medium leading-5 text-theme-accent-warm">
                {post.hashtags.map(tag => `#${tag}`).join(' ')}
              </p>
            )}

            {post.location && <p className="px-4 text-xs text-[var(--text-muted)]">{post.location}</p>}
            {!!post.taggedPeople?.length && <p className="px-4 text-xs text-[var(--text-muted)]">With {post.taggedPeople.map(person => '@' + person.username).join(', ')}</p>}
            {media && (
              <div data-post-player="" className="relative mx-3 min-w-0 overflow-hidden rounded-2xl bg-[var(--surface)]">
                {attachments.length > 1 ? (
                  <PostMediaCarousel
                    attachments={attachments}
                    alt={post.content || `Post by ${post.author.username || 'creator'}`}
                    autoplayOnView={false}
                  />
                ) : (
                  <PostMedia
                    src={media}
                    poster={attachments[0]?.poster}
                    isVideo={Boolean(/video/i.test(attachments[0]?.type || attachments[0]?.mimeType || '') || isVideoSource(media))}
                    alt={attachments[0]?.altText || (post.author.username ? `Post by ${post.author.username}` : 'Post media')}
                    autoplayOnView={false}
                    preload="metadata"
                  />
                )}
              </div>
            )}

            <div className="px-3 pt-1">
              <div className="flex min-h-10 items-center gap-1 text-xs text-white/60">
                <PostTimestamp value={post.createdAt} full className="tabular-nums" /><span>·</span><span className="tabular-nums">{typeof post.views === 'number' ? formatCount(post.views) : '0'} Views</span>
              </div>
              <footer className="flex w-full items-center justify-between border-y border-white/[.08]">
                <button type="button" onClick={openComments} className={toolClass()} aria-label="Go to comments">
                  <MessageCircle size={20} />
                  <span className="text-xs tabular-nums">{formatCount(commentCount)}</span>
                </button>
                <button type="button" onClick={() => void toggleRepost()} disabled={reposting}
                  aria-label={post.isReposted ? 'Undo repost' : 'Repost'} aria-pressed={Boolean(post.isReposted)}
                  className={toolClass(post.isReposted ? '!text-theme-accent-warm' : '')}>
                  <Repeat2 size={20} />
                  {!!post.reposts && <span className="text-xs tabular-nums">{formatCount(post.reposts)}</span>}
                </button>
                <motion.button
                  type="button"
                  onClick={() => { setLikePulse(value => value + 1); void toggleLike(); }}
                  whileTap={{ scale: 0.9 }}
                  transition={{ type: 'spring', stiffness: 520, damping: 18 }}
                  className={toolClass(liked ? '!text-theme-accent-warm' : 'text-white/55')}
                  aria-label={liked ? 'Unlike post' : 'Like post'}
                  aria-pressed={liked}
                >
                  <motion.span key={likePulse} initial={{ scale: 0.55, rotate: -24 }} animate={{ scale: [0.55, 1.38, 0.94, 1], rotate: [-24, 9, -4, 0] }} transition={{ duration: 0.42, times: [0, 0.42, 0.72, 1], ease: 'easeOut' }}>
                    <Heart size={20} className={liked ? 'fill-current' : ''} />
                  </motion.span>
                  <motion.span key={likeCount} initial={{ y: 3, opacity: 0.55 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.16 }} className="text-xs tabular-nums">{formatCount(likeCount)}</motion.span>
                </motion.button>
                <button
                  type="button"
                  onClick={() => void toggleSave()}
                  className={toolClass(savedState ? '!text-theme-accent-bright' : 'text-white/55')}
                  aria-label={savedState ? 'Remove from saved' : 'Save post'}
                  aria-pressed={savedState}
                >
                  <BookmarkIcon size={20} saved={savedState} />
                  {!!post.savesCount && <span className="text-xs tabular-nums">{formatCount(post.savesCount)}</span>}
                  <span className="sr-only">{savedState ? 'Saved' : 'Save'}</span>
                </button>
                <button type="button" onClick={() => setShareOpen(true)} className={toolClass()} aria-label="Share post">
                  <Share2 size={20} />
                  <span className="text-xs tabular-nums">{formatCount(shareCount)}</span>
                </button>
              </footer>

            </div>
          </article>
        </section>

        <aside
          id="comments"
          ref={conversationRef}
          aria-label="Post comments"
          className="min-w-0 scroll-mt-12 bg-[var(--background)]"
        >
          {token ? (
            <CommentPanel
              kind="post"
              hideEmojiPicker
              enableAttachments
              postId={id}
              postAuthor={post.author}
              sourceText={visibleText || ''}
              sourceImage={media && !isVideoSource(media) ? media : attachments[0]?.poster}
              initialCount={commentCount}
              token={token}
              currentUser={user}
              inline
              compact
              onClose={() => undefined}
              onCountChange={count => setPost(current => current ? { ...current, commentsCount: count, comments: count } : current)}
            />
          ) : (
            <div className="px-4 py-14 text-center">
              <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-white/[0.04]">
                <MessageCircle size={20} className="text-white/30" />
              </div>
              <p className="mt-3 text-sm font-medium text-white/65">Sign in to join the conversation.</p>
              <button
                type="button"
                onClick={() => router.push('/login')}
                className="mt-4 inline-flex min-h-10 items-center rounded-full bg-theme-accent-base px-5 text-sm font-semibold text-black transition hover:bg-theme-accent-bright"
              >
                Sign in
              </button>
            </div>
          )}
        </aside>
      </div>

      <AnimatePresence>
        {moreOpen && post && (
          <FeedPostMoreSheet
            mediaTarget={{ path: '/post/' + post.id, creator: post.author.id,
              video: document.querySelector<HTMLVideoElement>('[data-post-player] video') }}
            item={{ ...post, saved: savedState }}
            share={destination => { setMoreOpen(false); void share(destination); }}
            download={canDownloadPostVideo(post) ? () => void downloadPostVideo(post, toast, setDownloadProgress) : undefined}
            downloadProgress={downloadProgress}
            isOwn={isOwn}
            dropdown
            close={() => setMoreOpen(false)}
            openProfile={() => { setMoreOpen(false); router.push(`/profile/${post.author.username}`); }}
            save={() => { void toggleSave(); setMoreOpen(false); }}
            remove={() => { setMoreOpen(false); setDeleteConfirm(true); }}
          />
        )}
      </AnimatePresence>
      {typeof document !== 'undefined' && createPortal(<AnimatePresence>
        {shareOpen && post && (
          <FeedPostShareSheet postId={post.id} title="Share post" close={() => setShareOpen(false)} share={destination => void share(destination)} />
        )}
      </AnimatePresence>, document.body)}

      {deleteConfirm && (
        <DeleteConfirmDialog
          title="Delete this post?"
          description="This cannot be undone. The post will be removed from VANTA immediately."
          confirmLabel="Delete post"
          busy={deleting}
          onCancel={() => { if (!deleting) setDeleteConfirm(false); }}
          onConfirm={() => void confirmDelete()}
        />
      )}
    </main>
  );
}

const formatCount = (value: number) => value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M` : value >= 1_000 ? `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}K` : String(value);


function PostDetailSkeleton() {
  return (
    <div className="mx-auto w-full min-w-0 px-3 sm:px-5">
      <div className="flex items-start gap-3 pt-4">
        <Skeleton variant="circular" width={44} height={44} />
        <div className="flex-1 space-y-2 pt-1">
          <Skeleton className="w-32" />
          <Skeleton className="w-20" />
        </div>
      </div>
      <div className="mt-4 space-y-2">
        <Skeleton />
        <Skeleton className="w-3/4" />
      </div>
      <Skeleton variant="rectangular" height={240} className="mt-4 rounded-xl" />
      <div className="mt-4 flex items-center justify-between pb-2">
        <Skeleton className="w-14" />
        <Skeleton className="w-14" />
        <Skeleton className="w-14" />
        <Skeleton className="w-14" />
      </div>
    </div>
  );
}

function PostErrorState({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="mx-auto w-full min-w-0 px-4 py-16 text-center">
      <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-white/[0.04]"><RefreshCw size={22} className="text-white/40" /></div>
      <h1 className="mt-4 text-lg font-semibold text-white">Couldn&apos;t load this post.</h1>
      <p className="mx-auto mt-2 max-w-xs text-sm leading-6 text-white/50">It may have been deleted or VANTA couldn&apos;t reach it. Try again in a moment.</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <button type="button" onClick={onRetry} className="rounded-lg bg-[#f5f5f5] px-5 py-3 text-sm font-semibold text-black transition hover:bg-white">Retry</button>
        <Link href="/home" className="rounded-lg border border-white/15 px-5 py-3 text-sm font-semibold text-white/75 transition hover:text-white">Back to VANTA</Link>
      </div>
    </div>
  );
}
