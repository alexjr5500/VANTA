'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Video } from 'lucide-react';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import { isVideoMediaSource, videoPosterCandidates } from '@/lib/postVideoPoster';
import { useConstrainedNetwork,useConfirmedWifi } from '@/lib/useConstrainedNetwork';
import {useContentPrefs} from '@/lib/useContentPrefs';
import {networkPolicyAllows,reducedPublicMedia,compactPostImagePreview} from '@/lib/mediaNetworkPolicy';

/** One attachment of a VANTA multi-media post (API shape from /api/feed). */
export interface PostAttachment {
  id?: string;
  url: string;
  poster?: string;
  type?: string;
  mimeType?: string;
  altText?: string;
}

/**
 * PostMedia
 * ---------
 * Shared, reusable post media renderer for VANTA.
 *
 * The VANTA principle for post content is:
 *
 *   "Fit the content to the post — don't crop the content to fit the post."
 *
 * Every image / video rendered through this component keeps its FULL content
 * visible and preserves its ORIGINAL aspect ratio. We never force a fixed
 * browser box (no `aspect-[9/16]` trap), never use `object-fit: cover`, and
 * never crop edges. The media is letterboxed with `object-contain` inside a
 * RESPONSIVE container that grows to the media's natural proportions but is
 * capped with sensible maximum dimensions so it never destroys the feed or
 * page layout.
 *
 * This guarantees consistent behaviour across Home, Profile, Post detail,
 * search/discovery, feeds and any modal/viewer that uses the normal post
 * component.
 */

type PostMediaProps = {
  /** Resolved or raw media URL (image or video). */
  src: string;
  /** Video poster frame. */
  poster?: string;
  /** Accessible label. */
  alt: string;
  /** True when the source is a video (reel / video post). */
  isVideo?: boolean;
  /** Preload the video (default: metadata). */
  preload?: 'none' | 'metadata' | 'auto';
  /** Called when the media is double-clicked (e.g. toggle like). */
  onDoubleClick?: () => void;
  /** Autoplay the video while it is on screen (default true). */
  autoplayOnView?: boolean;
  /** Start muted (default false). */
  defaultMuted?: boolean;
  /** Whether to render the centered play affordance (default true for video). */
  showPlay?: boolean;
  /** Extra className for the underlying media element. */
  className?: string;
  /** Keep feed media compact so the next post remains visible. */
  feedCompact?: boolean;
};

/** Regex used to tell video sources apart from plain images. */
export const isVideoSource = isVideoMediaSource;

/** Keep the existing fixed feed geometry and accessible full image. Both
 * requests stay lazy; the tiny decorative preview disappears on full load or
 * error and is never a prerequisite for displaying the actual photo. */
function CompactPostImage({src, preview, alt, onDoubleClick, onError, className}: {
  src: string; preview: string; alt: string; onDoubleClick?: () => void;
  onError: () => void; className?: string;
}) {
  const [settled, setSettled] = useState(false);
  const [failedPreview, setFailedPreview] = useState('');
  return (
    <div className="relative mx-auto aspect-[16/9] w-full overflow-hidden bg-black">
      {!settled && preview && failedPreview !== preview && (
        <img
          src={preview}
          alt=""
          aria-hidden="true"
          loading="lazy"
          decoding="async"
          onError={() => setFailedPreview(preview)}
          className="pointer-events-none absolute inset-0 h-full w-full object-cover blur-sm"
        />
      )}
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={() => setSettled(true)}
        onError={() => { setSettled(true); onError(); }}
        onDoubleClick={onDoubleClick}
        className={`absolute inset-0 h-full w-full object-cover ${className ?? ''}`}
      />
    </div>
  );
}

export default function PostMedia({
  src,
  poster,
  alt,
  isVideo,
  preload = 'metadata',
  onDoubleClick,
  autoplayOnView = true,
  defaultMuted = false,
  showPlay = true,
  className,
  feedCompact = false,
}: PostMediaProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const muted = defaultMuted;
  const [playing, setPlaying] = useState(false);
  const progressRef = useRef<HTMLDivElement>(null);
  const constrained = useConstrainedNetwork();
  const {prefs,hydrated}=useContentPrefs();
  const wifi=useConfirmedWifi();
  const conserveFeedData = feedCompact && (constrained || prefs.lowerData);
  const original=resolveMediaUrl(src);
  const video = isVideo ?? (original ? isVideoSource(original) : false);
  const low=hydrated&&(constrained||prefs.lowerData||!networkPolicyAllows(video?prefs.videoPolicy:prefs.imagePolicy,wifi,video?prefs.quality!=='sd':true));
  const variant=low?reducedPublicMedia(original,video?'video':'image'):original;
  const [failedVariant,setFailedVariant]=useState('');
  const resolved=failedVariant===variant?original:variant;
  const [decodedSource, setDecodedSource] = useState('');
  const [failedPosters, setFailedPosters] = useState<string[]>([]);
  const posterCandidate = video ? videoPosterCandidates(original, resolveMediaUrl(poster)).find(url => !failedPosters.includes(url)) : undefined;
  const frameReady = decodedSource === resolved;
  // Hide the native Android WebView's default giant play-poster until a
  // video frame has actually decoded. The explicit poster remains a real img
  // with error handling and a bounded fallback to the CDNs first frame.


  // Feed videos must stop as soon as the user starts scrolling, even when
  // autoplay is disabled and the video was started manually. Autoplay remains
  // preference-controlled; visibility always controls pausing.
  useEffect(() => {
    if (!video) return;
    const frame = frameRef.current;
    const element = videoRef.current;
    if (!frame || !element) return;
    let disposed = false;
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(
      ([entry]) => {
        const visible = entry.isIntersecting && entry.intersectionRatio >= 0.25;
        if (disposed) return;
        if (visible && autoplayOnView && !conserveFeedData && !document.hidden) {
          if (element.paused) void element.play().catch(() => undefined);
        } else if (!visible || document.hidden) {
          element.pause();
          setPlaying(false);
        }
      },
      { threshold: [0, 0.25] },
    );
    const pauseWhileScrolling = () => {
      if (feedCompact && !element.paused) {
        element.pause();
        setPlaying(false);
      }
    };
    const pauseWhenHidden = () => {
      if (document.hidden) {
        element.pause();
        setPlaying(false);
      }
    };
    observer?.observe(frame);
    if (feedCompact) window.addEventListener('scroll', pauseWhileScrolling, true);
    document.addEventListener('visibilitychange', pauseWhenHidden);
    return () => {
      disposed = true;
      observer?.disconnect();
      window.removeEventListener('scroll', pauseWhileScrolling, true);
      document.removeEventListener('visibilitychange', pauseWhenHidden);
      element.pause();
    };
  }, [video, autoplayOnView, feedCompact, conserveFeedData, resolved]);

  useEffect(() => {
    if (progressRef.current) progressRef.current.style.width = '0%';
  }, [resolved]);

  useEffect(() => {
    const element = videoRef.current;
    // A failed legacy poster can become unavailable *after* loadedmetadata.
    // Seek for a real frame in that case as well, without starting playback.
    if (!video || conserveFeedData || posterCandidate || frameReady || !element ||
        element.readyState < 1 || element.currentTime !== 0 ||
        !Number.isFinite(element.duration) || element.duration <= 0) return;
    try { element.currentTime = Math.min(0.1, element.duration / 2); } catch { /* keep the neutral placeholder */ }
  }, [video, conserveFeedData, posterCandidate, frameReady, resolved]);

  const togglePlay = () => {
    const element = videoRef.current;
    if (!element) return;
    if (element.paused) {
      void element.play().catch(() => setPlaying(false));
    } else {
      element.pause();
      setPlaying(false);
    }
  };

  if (!resolved) return null;

  if (video) {
    return (
      <div
        ref={frameRef}
        className={`relative mx-auto w-full bg-black ${feedCompact ? 'aspect-[3/2] overflow-hidden' : 'min-h-48 pt-14'}`}
      >
        <video
          ref={videoRef}
          src={resolved}
          muted={muted}
          loop
          playsInline
          preload={conserveFeedData ? 'none' : preload}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onError={() => {setPlaying(false);setDecodedSource('');if(resolved!==original)setFailedVariant(variant);}}
          onLoadedData={() => setDecodedSource(resolved)}
          onSeeked={event => { if (event.currentTarget.readyState >= 2) setDecodedSource(resolved); }}

          onLoadedMetadata={(event) => {
            const element = event.currentTarget;
            if (element.closest('[data-post-player]')) {
              const time = Number(new URLSearchParams(location.search).get('t'));
              if (time > 0 && time < element.duration) { element.currentTime = time; return; }
            }
            // When older uploads have no generated poster, seek a tiny amount
            // into the clip so WebView/Chromium decodes a visible preview frame
            // without downloading the whole video or autoplaying it.
            if (!conserveFeedData && !posterCandidate && element.currentTime === 0 && Number.isFinite(element.duration) && element.duration > 0) {
              try { element.currentTime = Math.min(0.1, element.duration / 2); } catch { /* metadata-only preview */ }
            }
          }}
          onClick={togglePlay}
          onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); togglePlay(); } }}
          tabIndex={0}
          role="button"
          onDoubleClick={onDoubleClick}
          onTimeUpdate={(event) => {
            const element = event.currentTarget;
            // The progress bar is presentation only; avoid rerendering the media tree on every timeupdate.
            const percent = Number.isFinite(element.duration) && element.duration > 0 ? Math.min(100, Math.max(0, element.currentTime / element.duration * 100)) : 0;
            if (progressRef.current) progressRef.current.style.width = `${percent}%`;
          }}
          style={{ opacity: frameReady ? 1 : 0 }}
          className={`${feedCompact ? 'absolute inset-0 h-full w-full object-cover' : 'block h-auto max-h-[min(76dvh,820px)] w-full object-contain'} ${className ?? ''}`}
          aria-label={`${playing ? 'Pause' : 'Play'} video: ${alt}`}
        />
        {posterCandidate && !playing && !frameReady && <img
          src={posterCandidate}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedPosters(previous => [...previous, posterCandidate])}
          className={`pointer-events-none absolute inset-0 h-full w-full ${feedCompact ? 'object-cover' : 'object-contain'}`}
        />}
        {showPlay && !playing && (
          <button
            type="button"
            onClick={togglePlay}
            aria-label="Play video"
            className="absolute left-1/2 top-1/2 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-black/60 text-white backdrop-blur"
          >
            <Video size={22} />
          </button>
        )}
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-white/15">
          <div ref={progressRef} className="h-full bg-[#f5f5f5]" style={{ width: '0%' }} />
        </div>
      </div>
    );
  }

  // Home feed images use a consistent 16:9 frame; other contexts retain
  // their natural proportions. Cropping is confined to the Home feed frame.
  if (feedCompact) {
    return (
      <CompactPostImage
        key={resolved}
        src={resolved}
        preview={compactPostImagePreview(original, hydrated && !low && !conserveFeedData && resolved === original)}
        alt={alt}
        onDoubleClick={onDoubleClick}
        onError={() => { if (resolved !== original) setFailedVariant(variant); }}
        className={className}
      />
    );
  }

  return (
    <img
      src={resolved}
      onError={()=>{if(resolved!==original)setFailedVariant(variant);}}
      alt={alt}
      loading="lazy"
      decoding="async"
      onDoubleClick={onDoubleClick}
      className={`mx-auto block h-auto max-h-[min(76dvh,820px)] w-full object-contain ${className ?? ''}`}
    />
  );
}

const isVideoAttachment = (attachment: PostAttachment) => {
  const resolvedUrl = attachment.url || '';
  return (
    /video/i.test(attachment.mimeType || '') ||
    /video/i.test(attachment.type || '') ||
    isVideoSource(resolvedUrl)
  );
};

/**
 * PostMediaCarousel
 * -----------------
 * Renders a VANTA post that carries MORE THAN ONE attachment (multiple photos,
 * multiple videos, or a mix). Each item keeps its own original aspect ratio
 * through <PostMedia /> — nothing is cropped or stretched.
 *
 * Single-attachment posts are NOT rendered through here: they keep using
 * <PostMedia /> directly, so the existing feed behaviour is untouched.
 */
export function PostMediaCarousel({
  attachments,
  alt,
  onDoubleClick,
  autoplayOnView,
  feedCompact = false,
}: {
  attachments: PostAttachment[];
  alt: string;
  onDoubleClick?: () => void;
  autoplayOnView?: boolean;
  feedCompact?: boolean;
}) {
  const [index, setIndex] = useState(0);
  const count = attachments.length;

  // Clamp if the attachment list changes (edit/refresh) while a later slide is
  // active, so the carousel can never point at a missing item.
  useEffect(() => {
    setIndex((current) => (current > count - 1 ? 0 : current));
  }, [count]);

  if (count <= 1) {
    const only = attachments[0];
    if (!only) return null;
    return (
      <PostMedia
        src={only.url}
        poster={only.poster}
        isVideo={isVideoAttachment(only)}
        alt={only.altText || alt}
        autoplayOnView={autoplayOnView}
        feedCompact={feedCompact}
        onDoubleClick={onDoubleClick}
      />
    );
  }

  const active = attachments[index];
  const go = (delta: number) => setIndex((current) => (current + delta + count) % count);

  return (
    <div className="relative">
      <PostMedia
        key={active.url + index}
        src={active.url}
        poster={active.poster}
        isVideo={isVideoAttachment(active)}
        alt={active.altText || alt}
        autoplayOnView={autoplayOnView}
        feedCompact={feedCompact}
        onDoubleClick={onDoubleClick}
      />

      {count > 1 && (
        <>
          <button
            type="button"
            onClick={() => go(-1)}
            aria-label="Previous media"
            className="absolute left-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full border border-white/10 bg-black/55 text-white backdrop-blur transition hover:bg-black/75 active:scale-95"
          >
            <ChevronLeft size={18} />
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            aria-label="Next media"
            className="absolute right-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full border border-white/10 bg-black/55 text-white backdrop-blur transition hover:bg-black/75 active:scale-95"
          >
            <ChevronRight size={18} />
          </button>

          {/* Position indicator — reads "2 / 5" so the total is always clear. */}
          <div className="pointer-events-none absolute bottom-3 right-3 rounded-full bg-black/65 px-2.5 py-1 text-[11px] font-medium tabular-nums text-white backdrop-blur">
            {index + 1} / {count}
          </div>

          {/* Dot track doubles as the primary, touch-friendly navigation. */}
          <div className="pointer-events-auto absolute inset-x-0 bottom-3 flex justify-center gap-1.5">
            {attachments.map((attachment, dotIndex) => (
              <button
                key={attachment.id ?? attachment.url ?? dotIndex}
                type="button"
                onClick={() => setIndex(dotIndex)}
                aria-label={`Show media ${dotIndex + 1} of ${count}`}
                aria-current={dotIndex === index}
                className={`h-1.5 rounded-full transition ${
                  dotIndex === index ? 'w-5 bg-white' : 'w-1.5 bg-white/45 hover:bg-white/70'
                }`}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}