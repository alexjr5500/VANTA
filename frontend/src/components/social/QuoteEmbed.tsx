'use client';

import VideoThumbnail from '@/components/social/VideoThumbnail';
import { isVideoMediaSource } from '@/lib/postVideoPoster';
import PostTimestamp from '@/components/social/PostTimestamp';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Avatar from '@/components/ui/Avatar';
import VerificationBadge from '@/components/ui/VerificationBadge';
import { useAuth } from '@/context/AuthContext';
import { apiGet } from '@/lib/apiClient';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import type { QuoteRef } from '@/lib/quotePost';
import { previewExcerpt } from '@/lib/linkify';

type Loaded = Record<string, any> | null;

const authorOf = (item: Record<string, any>) => item.author || item.user || item.creator || {};
const mediaOf = (item: Record<string, any>) => {
  const first = Array.isArray(item.attachments) ? item.attachments[0] : null;
  return resolveMediaUrl(first?.thumbnailUrl || first?.posterUrl || first?.url || item.thumbnailUrl || item.thumbnail || item.mediaUrl || item.media || item.image || item.videoUrl || item.playbackUrl || '') || '';
};
const isVideoUrl = (url: string) => /\.(mp4|webm|mov|m3u8)(\?|$)/i.test(url);

// X-style quoted post card: author, text, first media, clickable to the source post.
export default function QuoteEmbed({ quote, className = '', defer = false }: { quote: QuoteRef; className?: string; defer?: boolean }) {
  const router = useRouter();
  const { token } = useAuth();
  const key = `${quote.kind}:${quote.id}`;
  const previewRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const shouldLoad = !defer || visible;
  useEffect(() => {
    if (shouldLoad) return;
    const node = previewRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: '240px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [shouldLoad]);
  const [result, setResult] = useState<{ key: string; token: string | null; data: Loaded }>();
  const data = result?.key === key && result.token === token ? result.data : undefined;

  useEffect(() => {
    if (!shouldLoad) return;
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      if (active) setResult({ key, token, data: null });
      controller.abort();
    }, 15000);
    const path = quote.kind === 'reel' ? `/api/reels/${encodeURIComponent(quote.id)}` : `/api/feed/${encodeURIComponent(quote.id)}`;
    void apiGet<Record<string, any>>(path, token || undefined, { skipCache: true, signal: controller.signal })
      .then(res => { const v = res?.id ? res : null; if (active) setResult({ key, token, data: v }); })
      .catch(() => { if (active) setResult({ key, token, data: null }); })
      .finally(() => window.clearTimeout(timeout));
    return () => { active = false; window.clearTimeout(timeout); controller.abort(); };
  }, [key, quote.id, quote.kind, token, shouldLoad]);

  const open = (e: React.SyntheticEvent) => { e.stopPropagation(); router.push(quote.path); };
  const base = `block w-full min-w-0 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] text-left transition hover:bg-[var(--surface-secondary)] ${className}`;

  if (data === undefined) return <div ref={previewRef} className={`${base} flex min-h-20 items-center px-3 text-xs opacity-75`} aria-busy={shouldLoad}>{shouldLoad ? "Loading shared post…" : "Shared post"}</div>;
  if (data === null) return <button type="button" onClick={open} className={`${base} p-3 text-[13px] text-[var(--text-secondary)]`}>This post is unavailable. Tap to open the link.</button>;

  const author = authorOf(data);
  const text = String(data.content || data.description || data.caption || data.title || '');
  const media = mediaOf(data);
  const attachment = data.attachments?.[0];
  const videoSource = resolveMediaUrl(attachment?.url || data.videoUrl || data.playbackUrl || data.mediaUrl || data.media || '');
  const video = /video/i.test(attachment?.type || attachment?.mimeType || '') || isVideoMediaSource(videoSource);
  const poster = attachment?.thumbnailUrl || attachment?.posterUrl || data.thumbnailUrl || data.thumbnail;

  const avatar = author.profile?.avatarUrl || author.avatarUrl || author.avatar || author.profilePicture || '';
  return (
    <button type="button" onClick={open} aria-label={`Quoted post by ${author.username || 'creator'}`} className={base}>
      <div className="flex items-center gap-1.5 px-3 pt-2.5">
        <Avatar userId={author.id} name={author.fullName || author.username} src={avatar} alt={author.username || 'Creator'} size="sm" wrapperClassName="!h-5 !w-5" className="!h-5 !w-5" />
        <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">{author.fullName || author.username || 'VANTA creator'}</span>
        {author.verified && author.verificationType && <VerificationBadge type={author.verificationType} size="sm" />}
        {author.username && <span className="truncate text-[12px] text-[var(--text-secondary)]">@{author.username}</span>}
        <PostTimestamp value={data.createdAt} prefix="· " className="shrink-0 text-[11px] text-[var(--text-muted)]" />
      </div>
      {text && <p className="line-clamp-4 whitespace-pre-wrap break-words px-3 pt-1 text-[13px] leading-[1.35] text-[var(--text-primary)]">{previewExcerpt(text)}</p>}
      {(media || video) && (video || isVideoUrl(media)
        ? <div className="mt-2 aspect-video max-h-64 overflow-hidden"><VideoThumbnail source={videoSource || media} poster={poster} alt="Quoted video thumbnail" /></div>
        // eslint-disable-next-line @next/next/no-img-element
        : <img src={media} alt="" loading="lazy" decoding="async" className="mt-2 max-h-64 w-full object-cover" />)}
      <div className="h-2.5" />
    </button>
  );
}
