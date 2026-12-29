'use client';

import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Phone, PhoneOff, ChevronDown } from 'lucide-react';
import Avatar from '@/components/ui/Avatar';
import type { CallStatus, CallType } from '@/lib/hooks/useChatCalls';
import { cn } from '@/lib/utils';

// ============================================================================
// Global incoming-call banner
// ============================================================================
// Shown at the top of WHATEVER page the recipient is currently viewing when a
// private 1-to-1 call arrives. The banner stays until the call is answered,
// declined, cancelled by the caller, or times out. Answering opens the full
// call interface (rendered globally by AppLayout); declining rejects the call.
// The VANTA ringtone (frontend/public/sounds) plays only while an incoming call
// is active and stops as soon as the incoming-call state ends.
// ============================================================================

// Ringtone asset served from the public/ static directory.
const RINGTONE_SRC = '/sounds/vanta-ringtone.mp3';
// Clearly audible without being excessively loud.
const RINGTONE_VOLUME = 0.6;

export interface IncomingCallBannerProps {
  status: CallStatus;
  callType: CallType;
  peerName: string;
  peerAvatar?: string | null;
  peerId?: string | null;
  onAnswer: () => void;
  onDecline: () => void;
}

export default function IncomingCallBanner({
  status,
  callType,
  peerName,
  peerAvatar,
  peerId,
  onAnswer,
  onDecline,
}: IncomingCallBannerProps) {
  const reduceMotion = useReducedMotion();
  const [minimized, setMinimized] = useState(false);
  useEffect(() => { if (status !== 'incoming') setMinimized(false); }, [status]);
  const isVideo = callType === 'video';
  const label = isVideo ? 'Incoming video call' : 'Incoming voice call';

  // ONE audio element for the lifetime of this component, created lazily on the
  // first incoming call and reused for every later call. Reusing a single
  // instance guarantees an active incoming call can never have overlapping or
  // duplicated ringtone playback, and no new object is created when the
  // incoming-call state updates.
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const stopRingtone = () => {
      const audio = audioRef.current;
      if (!audio) return;
      try {
        audio.pause();
        // Rewind so the next incoming call always starts from the beginning.
        audio.currentTime = 0;
      } catch {
        // Never let audio cleanup break the incoming-call UI.
      }
    };

    // No longer an active incoming call (answered, declined, cancelled by the
    // caller, timed out, failed, state gone, or this component unmounting):
    // silence the ringtone immediately.
    if (status !== 'incoming') {
      stopRingtone();
      return;
    }

    // Lazy single instance. `useEffect` never runs during SSR, so Audio is only
    // ever constructed in the browser.
    if (!audioRef.current) {
      const audio = new Audio(RINGTONE_SRC);
      audio.loop = true; // loop continuously while the incoming call is active
      audio.preload = 'auto';
      audio.volume = RINGTONE_VOLUME;
      audioRef.current = audio;
    }
    const audio = audioRef.current;
    if (!audio) return;

    // Every incoming call starts from the beginning.
    audio.currentTime = 0;

    const attemptPlay = () => {
      const el = audioRef.current;
      if (!el || !el.paused) return;
      void el.play().catch(() => {
        // Autoplay policies may reject playback because the call arrives over
        // the socket rather than from a user gesture. Swallow the rejection so
        // the banner keeps working — the user can still answer/decline — and
        // retry on the next gesture via the handlers below.
      });
    };

    attemptPlay();

    // Incoming calls are not a user gesture, so some browsers refuse the first
    // play(). Resume on the next interaction while the call is still incoming
    // (same pattern as the call overlay's remote media).
    const resume = () => attemptPlay();
    window.addEventListener('pointerdown', resume, { passive: true });
    window.addEventListener('touchstart', resume, { passive: true });
    window.addEventListener('keydown', resume);

    return () => {
      window.removeEventListener('pointerdown', resume);
      window.removeEventListener('touchstart', resume);
      window.removeEventListener('keydown', resume);
      stopRingtone();
    };
  }, [status]);

  return (
    <AnimatePresence>
      {status === 'incoming' && (
        <motion.div
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.2 }}
          className={cn('vanta-call-banner fixed z-[110] text-[var(--chat-ink)]',
            minimized ? 'inset-x-3 top-[max(12px,var(--chat-safe-top))]' : 'inset-0 flex flex-col bg-[var(--chat-chrome)]')}
          data-call-status="incoming" role="dialog" aria-modal={!minimized} aria-label={label}
        >
          {minimized ? (
            <div className="vanta-call-banner-row mx-auto flex w-full max-w-md items-center gap-3 rounded-xl bg-[var(--chat-chrome)] p-3">
              <Avatar userId={peerId} src={peerAvatar} alt={peerName || 'Caller'} size="lg" />
              <button type="button" className="min-h-11 min-w-0 flex-1 text-left" onClick={() => setMinimized(false)} aria-label="Expand incoming call">
                <span className="block truncate text-sm font-semibold">{peerName || 'VANTA user'}</span>
                <span className="block text-xs text-[var(--chat-muted)]">{label}</span>
              </button>
              <div className="vanta-call-banner-actions flex shrink-0 items-center gap-2">
                <button type="button" onClick={onAnswer} aria-label="Answer call" className="grid h-11 w-11 place-items-center rounded-full bg-[var(--success)] text-white"><Phone size={20}/></button>
                <button type="button" onClick={onDecline} aria-label="Decline call" className="grid h-11 w-11 place-items-center rounded-full bg-[var(--error)] text-white"><PhoneOff size={20}/></button>
              </div>
            </div>
          ) : (
            <>
              <div className="relative flex min-h-16 items-center justify-center pt-[max(12px,var(--chat-safe-top))]">
                <button type="button" onClick={() => setMinimized(true)} aria-label="Minimize incoming call" className="absolute left-4 grid h-11 w-11 place-items-center"><ChevronDown size={24}/></button>
                <p className="text-sm font-semibold tracking-wide text-[var(--chat-accent-ink)]">VANTA</p>
              </div>
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 px-6 text-center">
                <Avatar userId={peerId} src={peerAvatar} alt={peerName || 'Caller'} size="2xl" wrapperClassName="!h-[clamp(112px,42vmin,184px)] !w-[clamp(112px,42vmin,184px)]" className="!h-full !w-full" />
                <div>
                  <h2 className="max-w-[80vw] truncate text-2xl font-semibold sm:text-3xl">{peerName || 'VANTA user'}</h2>
                  <p className="mt-2 text-sm text-[var(--chat-muted)]">{label}</p>
                </div>
              </div>
              <div className="mx-auto flex w-full max-w-sm justify-around gap-6 px-5 pb-[max(26px,var(--chat-safe-bottom))] pt-4">
                <button type="button" onClick={onAnswer} className="flex flex-col items-center gap-2 text-sm"><span className="grid h-16 w-16 place-items-center rounded-full bg-[var(--success)] text-white"><Phone size={25}/></span>Accept</button>
                <button type="button" onClick={onDecline} className="flex flex-col items-center gap-2 text-sm"><span className="grid h-16 w-16 place-items-center rounded-full bg-[var(--error)] text-white"><PhoneOff size={25}/></span>Decline</button>
              </div>
            </>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
