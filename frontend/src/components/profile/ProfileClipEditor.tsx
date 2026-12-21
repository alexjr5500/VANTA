'use client';

import { useEffect, useRef, useState } from 'react';
import { X, Play, Pause, Check } from 'lucide-react';
import { generateFilmstrip } from '@/lib/videoTrim';

export type ProfileClipRange = { start: number; end: number };
export const PROFILE_SOURCE_MAX_SECONDS = 600;
export function profileClipRange(duration: number, requestedStart: number): ProfileClipRange {
  const length = Math.min(3, Math.max(0, duration));
  const start = Math.max(0, Math.min(requestedStart, Math.max(0, duration - length)));
  return { start, end: Math.min(duration, start + length) };
}

function timestamp(value: number): string {
  const minutes = Math.floor(value / 60);
  const seconds = (value - minutes * 60).toFixed(2).padStart(5, '0');
  return `${minutes}:${seconds}`;
}

/** A fixed three-second selection moves across the source timeline. The backend
 * performs the actual exact-range encoding, so no MediaRecorder is required. */
export default function ProfileClipEditor({ file, kind, onCancel, onApply }: {
  file: File;
  kind: 'avatar' | 'cover';
  onCancel: () => void;
  onApply: (range: ProfileClipRange) => void;
}) {
  const [src, setSrc] = useState('');
  const [duration, setDuration] = useState(0);
  const [start, setStart] = useState(0);
  const [strip, setStrip] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const range = profileClipRange(duration, start);
  const maxStart = Math.max(0, duration - 3);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      URL.revokeObjectURL(url);
      document.body.style.overflow = previousOverflow;
    };
  }, [file]);
  useEffect(() => {
    if (!src || duration <= 0) return;
    let active = true;
    void generateFilmstrip(src, duration, 9, undefined, true).then(value => {
      if (active) setStrip(value);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [src, duration]);
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); onCancel(); }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onCancel]);

  const seekStart = (value: number) => {
    const next = profileClipRange(duration, value);
    setStart(next.start);
    const video = videoRef.current;
    if (video) { video.pause(); video.currentTime = next.start; }
  };
  const play = () => {
    const video = videoRef.current;
    if (!video || !duration || error) return;
    if (!video.paused) { video.pause(); return; }
    if (video.currentTime < range.start || video.currentTime >= range.end - 0.02) video.currentTime = range.start;
    void video.play().catch(() => setError('Unable to play this video. Try another file.'));
  };

  return <div data-vanta-overlay role="dialog" aria-modal="true" aria-label={kind === 'avatar' ? 'Crop profile video' : 'Crop cover video'} className="fixed inset-0 z-[150] flex items-end justify-center bg-black/75 sm:items-center">
    <section className="flex max-h-[100dvh] w-full max-w-lg flex-col overflow-y-auto rounded-t-2xl bg-[var(--surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-[var(--text-primary)] sm:rounded-2xl">
      <header className="mb-4 flex items-center justify-between"><div><h2 className="text-base font-semibold">Crop {kind === 'avatar' ? 'profile' : 'cover'} video</h2><p className="text-xs opacity-65">Choose the three seconds you want to loop.</p></div><button type="button" autoFocus aria-label="Cancel video crop" onClick={onCancel} className="grid h-10 w-10 place-items-center rounded-full"><X size={21}/></button></header>
      <div className={`relative mx-auto w-full max-w-[320px] overflow-hidden bg-black ${kind === 'avatar' ? 'aspect-square rounded-full' : 'aspect-[3/1] rounded-lg'}`}>
        {src && <video ref={videoRef} src={src} muted playsInline preload="metadata" className="absolute inset-0 h-full w-full object-cover"
          onLoadedMetadata={event => { const video = event.currentTarget; if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth) { setError('Unable to read this video.'); return; } if (video.duration > PROFILE_SOURCE_MAX_SECONDS) { setError('Choose a video no longer than 10 minutes.'); return; } setDuration(video.duration); }}
          onTimeUpdate={event => { const video = event.currentTarget; if (duration && !video.paused && video.currentTime >= range.end) video.currentTime = range.start; }}
          onEnded={event => { const video = event.currentTarget; video.currentTime = range.start; void video.play().catch(() => setPlaying(false)); }}
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => setError('Unable to open this video. Choose a supported file.')} />}
        <button type="button" onClick={play} disabled={!duration || !!error} aria-label={playing ? 'Pause selected segment' : 'Play selected segment'} className="absolute inset-0 grid place-items-center disabled:opacity-40"><span className={`grid h-11 w-11 place-items-center rounded-full bg-black/60 text-theme-accent-light ${playing ? 'opacity-0 focus-visible:opacity-100' : ''}`}>{playing ? <Pause size={20}/> : <Play size={20}/>}</span></button>
      </div>
      {duration > 0 && <div className="mt-4">
        <div className="relative h-14 overflow-hidden rounded-lg border border-white/15 bg-black/30" style={strip ? {backgroundImage: `url("${strip}")`, backgroundSize: '100% 100%'} : undefined}>
          <div className="absolute inset-y-0 left-0 bg-black/60" style={{width: `${range.start / duration * 100}%`}}/>
          <div className="absolute inset-y-0 right-0 bg-black/60" style={{width: `${(duration - range.end) / duration * 100}%`}}/>
          <div className="pointer-events-none absolute inset-y-0 rounded border-2 border-theme-accent-classic" style={{left: `${range.start / duration * 100}%`, width: `${(range.end - range.start) / duration * 100}%`}}/>
          <input type="range" aria-label="Selected clip start time" min={0} max={maxStart} step="any" value={range.start} disabled={!maxStart} onChange={event => seekStart(Number(event.target.value))} className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"/>
        </div>
        <div className="mt-2 flex items-center justify-between gap-2 text-xs tabular-nums"><span>{timestamp(range.start)} – {timestamp(range.end)}</span><strong className="text-theme-accent-classic">{(range.end - range.start).toFixed(2)} s</strong></div>
        {maxStart > 0 && <label className="mt-3 flex items-center justify-between gap-2 text-xs">Start (seconds)<input type="number" min={0} max={maxStart} step={0.1} value={Number(range.start.toFixed(2))} onChange={event => { const value = Number(event.target.value); if (Number.isFinite(value)) seekStart(value); }} className="w-24 rounded-lg border border-white/15 bg-transparent px-2 py-2 text-right"/></label>}
        <p className="mt-2 text-xs opacity-65">Drag the timeline to choose a different segment. Video plays without sound.</p>
      </div>}
      {!duration && !error && <p role="status" className="mt-4 text-center text-sm">Preparing video…</p>}
      {error && <p role="alert" className="mt-4 text-sm text-red-400">{error}</p>}
      <div className="mt-5 flex gap-2"><button type="button" onClick={onCancel} className="min-h-11 flex-1 rounded-lg border border-white/15">Cancel</button><button type="button" disabled={!duration || !!error} onClick={() => { videoRef.current?.pause(); onApply(range); }} className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-theme-accent-classic font-semibold text-black disabled:opacity-40"><Check size={17}/>Use clip</button></div>
    </section>
  </div>;
}

/** Unsaved profile media loops only the selected window. */
export function ProfileClipPreview({ src, range, className }: { src: string; range: ProfileClipRange; className: string }) {
  const restart = (video: HTMLVideoElement) => { video.currentTime = range.start; void video.play().catch(() => undefined); };
  return <video src={src} muted autoPlay playsInline aria-hidden="true" className={className}
    onLoadedMetadata={event => restart(event.currentTarget)}
    onTimeUpdate={event => { const video = event.currentTarget; if (video.currentTime >= range.end || video.currentTime < range.start - 0.05) video.currentTime = range.start; }}
    onEnded={event => restart(event.currentTarget)} />;
}
