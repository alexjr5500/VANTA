'use client';

import { useEffect, useRef, useState } from 'react';
import { Play, Pause, Repeat2 } from 'lucide-react';
import Avatar from '@/components/ui/Avatar';
import { formatVideoTime } from '@/lib/videoTrim';

interface ReelDetailsEditorProps {
  file: File;
  duration: number;
  caption: string;
  onCaptionChange: (_caption: string) => void;
  onChooseAnother: () => void;
  disabled: boolean;
  avatar: string | null;
  userId?: string;
  username: string;
  displayName: string;
}

/** The details preview plays the exact file that the uploader will publish. */
export default function ReelDetailsEditor({
  file, duration, caption, onCaptionChange, onChooseAnother, disabled,
  avatar, userId, username, displayName,
}: ReelDetailsEditorProps) {
  const player = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [previewError, setPreviewError] = useState(false);

  useEffect(() => {
    const video = player.current;
    if (!video) return;
    const url = URL.createObjectURL(file);
    setPlaying(false);
    setPreviewError(false);
    video.src = url;
    return () => {
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    };
  }, [file]);

  useEffect(() => {
    if (disabled) player.current?.pause();
  }, [disabled]);

  const togglePlayback = () => {
    const video = player.current;
    if (!video || disabled) return;
    if (!video.paused) { video.pause(); return; }
    if (video.ended) video.currentTime = 0;
    setPreviewError(false);
    void video.play().catch(error => {
      // A deliberate pause/close can interrupt a pending play request.
      if (video.isConnected && error?.name !== 'AbortError') setPreviewError(true);
    });
  };

  const chooseAnother = () => {
    player.current?.pause();
    onChooseAnother();
  };

  return (
    <div className="mx-auto w-full max-w-[640px] space-y-5 pt-3">
      <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-black">
        <video ref={player} playsInline preload="auto" aria-label="Selected Reel preview"
          className="pointer-events-none absolute inset-0 h-full w-full object-contain"
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)} onCanPlay={() => setPreviewError(false)}
          onError={() => setPreviewError(true)} />
        <button type="button" aria-label={playing ? 'Pause Reel preview' : 'Play Reel preview'}
          disabled={disabled} onClick={togglePlayback}
          className="group absolute inset-0 grid place-items-center disabled:opacity-50">
          <span className={`grid h-14 w-14 place-items-center rounded-full border border-white/60 bg-black/60 text-white transition-opacity ${playing ? 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100' : ''}`}>
            {playing ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" className="ml-0.5" />}
          </span>
        </button>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-black/75 to-transparent px-3 pb-3 pt-8">
          <span className="rounded-full bg-black/65 px-3 py-2 text-xs font-medium tabular-nums text-white" aria-label={`Video duration ${formatVideoTime(duration)}`}>{formatVideoTime(duration)}</span>
          <button type="button" disabled={disabled} onClick={chooseAnother}
            className="pointer-events-auto flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--vanta-gold-bright)] bg-black/65 px-3 text-sm font-medium text-white disabled:opacity-50">
            <Repeat2 size={18} className="text-[var(--vanta-gold-bright)]" /> Change video
          </button>
        </div>
        {previewError && <p role="alert" className="pointer-events-none absolute inset-x-3 top-3 rounded-lg bg-black/80 p-2 text-center text-xs text-white">Preview unavailable. Try playing again or choose another video.</p>}
      </div>

      <div className="px-1">
        <label htmlFor="reel-caption" className="sr-only">Caption</label>
        <textarea id="reel-caption" rows={4} maxLength={1000} value={caption}
          onChange={event => onCaptionChange(event.target.value)} placeholder="Add a caption…"
          aria-describedby="reel-caption-count" disabled={disabled}
          className="block w-full resize-none border-0 bg-transparent px-1 py-2 text-base leading-relaxed text-[var(--text-primary)] caret-[var(--active)] outline-none shadow-none placeholder:text-[var(--text-secondary)] focus:border-0 focus:bg-transparent focus:shadow-none disabled:opacity-70" />
        <p id="reel-caption-count" className="mt-1 px-1 text-right text-xs tabular-nums text-[var(--text-muted)]">{caption.length}/1000</p>
      </div>

      <div className="flex items-center gap-3 px-1 py-2">
        <Avatar userId={userId} name={displayName || username} src={avatar} alt={username} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold text-[var(--text-primary)]">{displayName}</p>
          <p className="truncate text-sm text-[var(--text-secondary)]">Posting as @{username.toLowerCase()}</p>
        </div>
      </div>
    </div>
  );
}
