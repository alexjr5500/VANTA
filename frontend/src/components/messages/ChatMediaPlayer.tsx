'use client';

import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, Pause, Play } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useChatDataSaver } from '@/lib/chatDataSaver';
import { getVoicePlaybackRate, finiteVoiceDuration } from '@/lib/voicePlayback';
import { API_BASE_URL } from '@/lib/api';
import { canAnalyzeVoice, waveformFromSamples, WAVEFORM_BINS, WAVEFORM_MAX_BYTES, seekTime, mediaTime } from '@/lib/chatMediaPreview';
import { getVoiceNoteFooterLabels } from './voiceNoteLayout';
export { getVoiceNoteFooterLabels } from './voiceNoteLayout';

// ============================================================================
// CHAT MEDIA PLAYERS — compact voice notes + video messages.
//
// One shared component system is used by BOTH sent and received messages so
// every media bubble looks and behaves identically inside the existing VANTA
// chat bubbles:
//   - VoiceNotePlayer       → small inline voice-note player
//     (play/pause, waveform/progress, elapsed + total time)
//   - VideoMessagePreview   → compact aspect-preserving preview inside the bubble
//   - VideoFullscreenPlayer → tap-to-open full-screen viewer with autoplay
// ============================================================================

const formatVoiceTime = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const safe = Math.floor(seconds);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

// Only one voice note may play at a time, including across chat navigation.
let playingVoice: HTMLAudioElement | null = null;

async function readVoiceWaveform(src: string, signal: AbortSignal, localBlob?: Blob): Promise<{ values: number[]; duration: number }> {
  if (localBlob) {
    if (localBlob.size <= 0 || localBlob.size > WAVEFORM_MAX_BYTES) throw Error('Audio too large');
    const bytes = await localBlob.arrayBuffer();
    if (signal.aborted) throw Error('Cancelled');
    const context = new AudioContext({ sampleRate: 8000 });
    try {
      const audio = await context.decodeAudioData(bytes);
      return { values: waveformFromSamples(Array.from({ length: Math.min(2, audio.numberOfChannels) }, (_, i) => audio.getChannelData(i))), duration: audio.duration };
    } finally { await context.close().catch(() => undefined); }
  }
  const response = await fetch(src, { signal, credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' });
  if (!response.ok || !response.body) throw Error('Audio unavailable');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > WAVEFORM_MAX_BYTES) throw Error('Audio too large');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  if (signal.aborted || !size) throw Error('Cancelled');
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  const context = new AudioContext({ sampleRate: 8000 });
  try {
    const audio = await context.decodeAudioData(bytes.buffer);
    return { values: waveformFromSamples(Array.from({ length: Math.min(2, audio.numberOfChannels) }, (_, i) => audio.getChannelData(i))), duration: audio.duration };
  } finally { await context.close().catch(() => undefined); }
}

export interface ChatMediaAttachment {
  url: string;
  fileType: string;
  fileName?: string;
}

/** Compact inline voice-note player used for AUDIO message attachments. */
export function VoiceNotePlayer({ src, name, sentAt, isOwn = false, fileSize, localBlob, recordedDuration }: { src: string; name?: string; sentAt?: string; isOwn?: boolean; fileSize?: number; localBlob?: Blob; recordedDuration?: number }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const analysisRef = useRef<AbortController | null>(null);
  const attemptedRef = useRef(false);
  const analysisTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playRequestRef = useRef(0);
  const dataSaver = useChatDataSaver();
  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [waveform, setWaveform] = useState<number[] | null>(null);
  const [speed, setSpeed] = useState(1);
  const [error, setError] = useState('');
  const label = isPlaying ? 'Pause voice note' : `Play voice note${name ? ': ' + name : ''}`;

  useEffect(() => {
    const audio = audioRef.current;
    attemptedRef.current = false;
    setWaveform(null); setProgress(0); setDuration(finiteVoiceDuration(0, recordedDuration)); setError(''); setIsPlaying(false);
    setSpeed(getVoicePlaybackRate());
    return () => {
      playRequestRef.current += 1;
      if (analysisTimerRef.current !== null) clearTimeout(analysisTimerRef.current);
      analysisTimerRef.current = null;
      analysisRef.current?.abort();
      analysisRef.current = null;
      if (audio) { audio.pause(); if (playingVoice === audio) playingVoice = null; }
    };
  }, [src, recordedDuration]);
  useEffect(() => {
    if (dataSaver) {
      if (analysisTimerRef.current !== null) clearTimeout(analysisTimerRef.current);
      analysisTimerRef.current = null;
      analysisRef.current?.abort();
    }
  }, [dataSaver]);

  const analyze = () => {
    if ((!localBlob && dataSaver) || attemptedRef.current ||
        (!localBlob && !canAnalyzeVoice(src, API_BASE_URL, fileSize))) return;
    attemptedRef.current = true;
    const controller = new AbortController();
    analysisRef.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 10000);
    void readVoiceWaveform(src, controller.signal, localBlob).then(result => {
      if (!controller.signal.aborted) {
        setWaveform(result.values);
        setDuration(previous => finiteVoiceDuration(previous, result.duration));
      }
    }).catch(() => {
      // A transient read/decode error must not permanently disable analysis.
      if (analysisRef.current === controller) attemptedRef.current = false;
    }).finally(() => {
      window.clearTimeout(timer);
      if (analysisRef.current === controller) analysisRef.current = null;
    });
  };
  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.paused || playingVoice === audio) { playRequestRef.current += 1; audio.pause(); if (playingVoice === audio) playingVoice = null; return; }
    const request = ++playRequestRef.current;
    setError('');
    if (audio.error) audio.load();
    if (playingVoice && playingVoice !== audio) playingVoice.pause();
    playingVoice = audio;
    audio.playbackRate = speed;
    try {
      await audio.play();
      if (request !== playRequestRef.current || playingVoice !== audio) return;
      // Do not compete with the initial playback request for bandwidth/CPU.
      if (analysisTimerRef.current !== null) clearTimeout(analysisTimerRef.current);
      analysisTimerRef.current = setTimeout(() => {
        analysisTimerRef.current = null;
        if (playingVoice === audio && !audio.paused) analyze();
      }, 250);
    } catch {
      if (request !== playRequestRef.current || playingVoice !== audio) return;
      playingVoice = null;
      setError('Playback unavailable. Tap to retry.');
    }
  };
  const changeSpeed = () => {
    const next = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
    setSpeed(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  };
  const seek = (value: number) => {
    if (!audioRef.current || duration <= 0) return;
    try {
      audioRef.current.currentTime = seekTime(value, duration);
      setProgress(audioRef.current.currentTime);
    } catch { setError('Seeking unavailable. Try again after playback starts.'); }
  };
  const activeBars = duration > 0 ? Math.round((progress / duration) * WAVEFORM_BINS) : 0;
  const footer = getVoiceNoteFooterLabels(duration, sentAt);
  return <div className="vanta-voice-note flex w-[248px] max-w-full select-none items-center gap-2">
    <audio ref={audioRef} src={src} preload="none" className="hidden"
      onTimeUpdate={event => setProgress(event.currentTarget.currentTime)}
      onLoadedMetadata={event => { const value = event.currentTarget.duration; setDuration(previous => finiteVoiceDuration(value, previous)); }}
      onDurationChange={event => { const value = event.currentTarget.duration; setDuration(previous => finiteVoiceDuration(value, previous)); }}
      onPlay={() => setIsPlaying(true)} onPause={() => { setIsPlaying(false); if (playingVoice === audioRef.current) playingVoice = null; if (analysisTimerRef.current !== null) clearTimeout(analysisTimerRef.current); analysisTimerRef.current = null; }}
      onEnded={() => { setIsPlaying(false); setProgress(0); if (playingVoice === audioRef.current) playingVoice = null; if (audioRef.current) audioRef.current.currentTime = 0; }}
      onError={() => {
        setIsPlaying(false);
        if (playingVoice === audioRef.current) playingVoice = null;
        setError('Playback unavailable. Tap to retry.');
      }}/>
    <button type="button" onClick={() => void togglePlay()} aria-label={label} className="vanta-voice-play bg-[var(--active-soft)] text-[var(--active-bright)] grid h-11 w-11 shrink-0 place-items-center rounded-full">
      {isPlaying ? <Pause size={18}/> : <Play size={18} className="ml-0.5 fill-current"/>}
    </button>
    <div className="min-w-0 flex-1">
      <div className="relative flex h-8 items-center">
        <div className="flex h-full w-full items-center justify-between gap-[2px]" aria-hidden="true">
          {(waveform ?? Array(WAVEFORM_BINS).fill(.35)).map((bar, i) => <span key={i} className={cn('min-w-[2px] flex-1 rounded-full vanta-wave-bar', i < activeBars ? 'vanta-wave-played bg-[var(--active-bright)]' : 'bg-[var(--active-border)]')} style={{ height: Math.max(10, bar * 100) + '%' }}/>)}
        </div>
        <input type="range" min={0} max={duration || 1} step={0.1} value={seekTime(progress, duration)} disabled={duration <= 0} onChange={event => seek(Number(event.target.value))} aria-label="Seek voice note" aria-valuetext={mediaTime(progress) + ' of ' + mediaTime(duration)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0 focus-visible:opacity-100 disabled:cursor-default"/>
      </div>
      <div className="flex items-center justify-between gap-2 text-[10px] tabular-nums">
        <span>{progress > 0 || isPlaying ? mediaTime(progress) + (footer.duration ? ' / ' + footer.duration : '') : footer.duration || 'Voice note'}</span>
        {footer.timestamp && <span className={cn('opacity-80', isOwn && 'text-white/80')}>{footer.timestamp}</span>}
      </div>
      {error && <p className="mt-1 text-[10px]" role="status">{error}</p>}
    </div>
    <button type="button" onClick={changeSpeed} aria-label={`Playback speed ${speed} times; change speed`} className="vanta-voice-speed text-[var(--active-bright)] min-h-11 shrink-0 rounded-lg px-1 text-xs font-semibold">{speed}×</button>
  </div>;
}
// ============================================================================
// VIDEO MESSAGE PREVIEW — small, clean, aspect-preserving preview in Chat.
// ============================================================================

const PREVIEW_MAX_WIDTH = 288;
const PREVIEW_MAX_HEIGHT = 232;

/**
 * Compact video preview inside a chat bubble. The display size is computed from
 * the video's real dimensions as soon as metadata is ready (and a sensible
 * default is used before that) so media never distorts, overflows the chat or
 * jumps the layout while it loads. Tapping opens the full-screen player.
 */
export function VideoMessagePreview({
  attachment,
  onOpen,
}: {
  attachment: ChatMediaAttachment;
  onOpen: (_attachment: ChatMediaAttachment) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const dataSaver = useChatDataSaver();
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onLoaded = () => {
      const w = video.videoWidth;
      const h = video.videoHeight;
      if (w && h) setDims({ w, h });
    };
    const onDuration = () => { if (Number.isFinite(video.duration)) setDuration(video.duration); };
    video.addEventListener('loadedmetadata', onLoaded);
    video.addEventListener('loadedmetadata', onDuration);
    video.addEventListener('durationchange', onDuration);
    return () => {
      video.removeEventListener('loadedmetadata', onLoaded);
      video.removeEventListener('loadedmetadata', onDuration);
      video.removeEventListener('durationchange', onDuration);
    };
  }, []);

  // Pick the largest size that fits both constraints while preserving aspect.
  const ratio = dims && dims.h > 0 ? dims.w / dims.h : 16 / 9;
  const boxWidth = Math.round(Math.min(PREVIEW_MAX_WIDTH, ratio * PREVIEW_MAX_HEIGHT));
  const boxHeight = Math.round(Math.min(PREVIEW_MAX_HEIGHT, PREVIEW_MAX_WIDTH / ratio));

  return (
    <button
      type="button"
      onClick={() => onOpen(attachment)}
      aria-label={`Open ${attachment.fileName || 'video'} in full screen`}
      className="group relative block overflow-hidden rounded-[15px] border border-white/[0.06] bg-black text-left shadow-[0_8px_20px_rgba(0,0,0,.28)] transition hover:border-white/[0.12]"
      style={{ width: `${boxWidth}px`, maxWidth: '100%', height: `${boxHeight}px` }}
    >
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <video
        ref={videoRef}
        src={dataSaver ? undefined : attachment.url}
        muted
        playsInline
        preload={dataSaver ? 'none' : 'metadata'}
        className="h-full w-full object-contain"
      />
      {/* Centered play affordance */}
      <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <span className="grid h-10 w-10 place-items-center rounded-full bg-black/55 text-white shadow-lg ring-1 ring-white/25 transition group-hover:bg-black/75">
          <Play size={16} className="ml-0.5 fill-current" />
        </span>
      </span>
      {/* Duration badge */}
      {duration > 0 && (
        <span className="pointer-events-none absolute bottom-1.5 right-1.5 rounded-md bg-black/60 px-1.5 py-0.5 text-[9px] font-medium tabular-nums text-white">
          {formatVoiceTime(duration)}
        </span>
      )}
    </button>
  );
}

// ============================================================================
// FULL-SCREEN VIDEO VIEWER — tap a preview to open this immediately.
// ============================================================================

/**
 * Full-screen video viewer. Mounting it opens instantly over the chat, starts
 * playback automatically and keeps the video centered with its original aspect
 * ratio. Closing returns straight to the same chat position.
 */
export function VideoFullscreenPlayer({
  attachment,
  onClose,
}: {
  attachment: ChatMediaAttachment;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const video = videoRef.current;
    let cancelled = false;
    const attemptPlay = () => {
      if (!cancelled && video) video.play().catch(() => undefined);
    };
    if (video) {
      video.addEventListener('loadedmetadata', attemptPlay);
      attemptPlay();
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKey);
      if (video) {
        video.removeEventListener('loadedmetadata', attemptPlay);
        video.pause();
      }
    };
  }, [attachment.url]);

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={attachment.fileName || 'Video player'}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      className="fixed inset-0 z-[100] flex h-[var(--chat-viewport-height,100dvh)] w-screen flex-col overflow-hidden bg-black"
    >
      <button
        type="button"
        onClick={onClose}
        className="absolute left-3 top-[max(12px,env(safe-area-inset-top))] z-10 grid h-10 w-10 place-items-center rounded-full bg-black/50 text-white ring-1 ring-white/15 transition hover:bg-black/75"
        aria-label="Close video player"
      >
        <ArrowLeft size={19} />
      </button>
      <div className="flex min-h-0 flex-1 items-center justify-center px-1 pb-[max(16px,env(safe-area-inset-bottom))] pt-[max(60px,env(safe-area-inset-top))]">
        {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
        <video
          ref={videoRef}
          src={attachment.url}
          autoPlay
          playsInline
          controls
          controlsList="nodownload"
          disablePictureInPicture
          preload="auto"
          className="max-h-full max-w-full object-contain shadow-2xl"
        />
      </div>
    </motion.div>
  );
}