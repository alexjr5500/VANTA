'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  BadgeCheck,
  Camera,
  Check,
  ChevronRight,
  Clock,
  Image as ImageIcon,
  MessagesSquare,
  Plus,
  Sparkles,
  Video,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import type { MediaStorySource } from '@/components/story/StoryMediaEditor';
import { fetchStatusUsage, type StoryUsage } from '@/lib/storyApi';
import { dismissComposerKeyboard } from '@/lib/composerFocus';

// Keep global open-command registration in the eager shell. Only editor
// code is deferred; the native picker remains a deliberate in-editor tap.
function EditorLoading() {
  return <div className="flex h-full items-center justify-center bg-[#050506] text-theme-accent-bright" role="status" aria-live="polite">Loading Status editor…</div>;
}
const StoryComposerTextStory = dynamic(() => import('@/components/story/TextStoryEditor'), { ssr: false, loading: EditorLoading });
const StatusComposer = dynamic(() => import('@/components/story/StatusComposer'), { ssr: false, loading: EditorLoading });
const StoryMediaEditor = dynamic(() => import('@/components/story/StoryMediaEditor'), { ssr: false, loading: EditorLoading });

export type StoryComposerMode = 'menu' | 'text' | 'status' | 'media';

export interface StoryComposerProps {
  open: boolean;
  onClose: () => void;
  onRequestOpen?: () => void;
}

export interface StoryComposerOpenDetails {
  mode: StoryComposerMode;
  mediaSource?: MediaStorySource;
}

export type StoryComposerOpener = (details: StoryComposerOpenDetails) => void;

// Global open command so any consumer (Home tray, header button, profile) can
// open the composer without prop drilling into every page.
let openCommand: ((details: StoryComposerOpenDetails) => void) | null = null;
let statusPickerCommand: (() => void) | null = null;

/** The Android Status + action keeps its real user gesture for the native file picker. */
export function openStatusFilePicker(fallback: () => void): void {
  if (statusPickerCommand) statusPickerCommand();
  else fallback();
}
export function setStoryComposerOpener(fn: StoryComposerOpener | null): void {
  openCommand = fn;
}
export function openStoryComposer(details: StoryComposerOpenDetails): void {
  openCommand?.(details);
}

/** The three premium creation choices on the landing surface. */
type MenuChoice = 'media' | 'media-camera' | 'text';

interface MenuChoiceCard {
  id: MenuChoice;
  label: string;
  description: string;
  icon: React.ComponentType<{ size?: number | string; className?: string }>;
  /** mode + media source navigation for this choice. */
  target: { mode: Exclude<StoryComposerMode, 'menu'>; source?: MediaStorySource };
}

export const CREATE_STATUS_CHOICES: MenuChoiceCard[] = [
  {
    id: 'media',
    label: 'Photo & Video',
    description: 'Choose multiple photos or videos',
    icon: ImageIcon,
    target: { mode: 'media', source: 'gallery-mixed' },
  },
  {
    id: 'media-camera',
    label: 'Camera',
    description: 'Capture a photo or video instantly',
    icon: Camera,
    target: { mode: 'media', source: 'camera-photo' },
  },
  {
    id: 'text',
    label: 'Text Only',
    description: 'Write a text Status · up to 700 characters',
    icon: MessagesSquare,
    target: { mode: 'text' },
  },
];
/**
 * Full-screen Story/Status creation environment.
 *
 * The landing surface is a premium, cinematic VANTA experience: a layered
 * hero communicates the 24-hour Story concept visually, and "Choose Your
 * Media" presents three rich creation cards. Photo & Video opens the true
 * multi-file composer; Camera jumps straight into capture; Text Only launches
 * the premium text canvas. No fake controls — every choice routes to an
 * existing, working VANTA flow.
 */
export default function StoryComposer({ open, onClose, onRequestOpen }: StoryComposerProps) {
  const { user, token } = useAuth();
  const [mode, setMode] = useState<StoryComposerMode>('media');
  const [mediaSource, setMediaSource] = useState<MediaStorySource>('gallery-mixed');
  const [usage, setUsage] = useState<StoryUsage | null>(null);
  const reducedMotion = useReducedMotion();
  const [mediaSession, setMediaSession] = useState(0);

  // Enter the in-app Status gallery first. The secure Android photo picker
  // is opened by a deliberate tap on Recents, not automatically on Status +.
  // This prevents the duplicate picker flow while keeping device access
  // consent-based and requiring no broad media-library permissions.
  useEffect(() => {
    const openPicker = () => {
      setMediaSession(value => value + 1);
      setMediaSource('gallery-mixed');
      setMode('media');
      onRequestOpen?.();
    };
    statusPickerCommand = openPicker;
    return () => {
      if (statusPickerCommand === openPicker) statusPickerCommand = null;
    };
  }, [onRequestOpen]);

  // Receive global open commands (e.g. from the Home tray's add button).
  useEffect(() => {
    setStoryComposerOpener(details => {
      if (details.mode === 'media') setMediaSource(details.mediaSource || 'gallery-mixed');
      setMode(details.mode);
    });
    return () => setStoryComposerOpener(null);
  }, []);

  // Reset the closed session, not the first open frame. This preserves an
  // explicit open command and avoids mounting the wrong editor first.
  useEffect(() => {
    if (!open) {
      setMode('media');
      setMediaSource('gallery-mixed');
      setUsage(null);
    }
  }, [open]);

  // Only the optional menu needs its own quota badge. The media editor
  // independently reads quota for its selection and publishing controls.
  useEffect(() => {
    if (!open || mode !== 'menu' || !token || user?.verified) return;
    let live = true;
    void fetchStatusUsage(token).then(data => {
      if (live && typeof data?.used === 'number' && typeof data?.limit === 'number') setUsage(data);
    }).catch(() => undefined);
    return () => { live = false; };
  }, [open, mode, token, user?.verified]);

  // Warm only the text chunk after the user has opened Status. No device
  // gallery access, permission prompts or network API calls are prefetched.
  useEffect(() => {
    if (!open || mode !== 'media') return;
    const timer = window.setTimeout(() => {
      void import('@/components/story/TextStoryEditor').catch(() => undefined);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [open, mode]);

  // Lock scroll while the composer is open.
  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      if (!dismissComposerKeyboard()) onClose();
    };
    const onNativeBack = (event: Event) => {
      if (!event.defaultPrevented && dismissComposerKeyboard()) event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('vanta-native-back', onNativeBack, true);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('vanta-native-back', onNativeBack, true);
    };
  }, [open, onClose]);

  const handleClose = () => {
    onClose();
  };

  return (
    <>
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Create a Story or Status"
          className="vanta-creation-viewport fixed inset-x-0 z-[55] overflow-hidden bg-[#050506] text-white"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reducedMotion ? 0 : 0.12 }}
        >
          {mode === 'menu' && (
            <Menu
              user={user}
              usage={usage}
              onPick={(next) => {
                const card = CREATE_STATUS_CHOICES.find((choice) => choice.id === next);
                if (!card) return;
                if (card.target.mode === 'media' && card.target.source) setMediaSource(card.target.source);
                setMode(card.target.mode);
              }}
              onClose={handleClose}
            />
          )}

          <>
            {mode === 'text' && (
              <motion.div
                key="text"
                className="absolute inset-0 min-h-0"
                initial={false}
                animate={{ opacity: 1 }}
                transition={{ duration: 0 }}
              >
                <StoryComposerTextStory
                  onBack={() => setMode('media')}
                  onClose={handleClose}
                  onPhoto={() => { setMediaSource('gallery-mixed'); setMode('media'); }}
                  onVideo={() => { setMediaSource('camera-video'); setMode('media'); }}
                />
              </motion.div>
            )}

            {mode === 'status' && (
              <motion.div
                key="status"
                className="absolute inset-0 min-h-0"
                initial={false}
                animate={{ opacity: 1 }}
                transition={{ duration: 0 }}
              >
                <StatusComposer onBack={() => setMode('menu')} onClose={handleClose} />
              </motion.div>
            )}

            {mode === 'media' && (
              <motion.div
                key="media"
                className="absolute inset-0 min-h-0"
                initial={false}
                animate={{ opacity: 1 }}
                transition={{ duration: 0 }}
              >
                <StoryMediaEditor
                  key={mediaSession}
                  source={mediaSource}
                  onBack={handleClose}
                  onText={() => setMode('text')}
                  onClose={handleClose}
                />
              </motion.div>
            )}
          </>
        </motion.div>
      )}
    </AnimatePresence>
    </>
  );
}
/**
 * Premium landing surface — hero + "Choose Your Media" + Next CTA.
 * Kept intentionally free of large copy blocks: the hero communicates the
 * 24-hour Story concept visually, and the three choice cards are the only
 * actions on the page.
 */
function Menu({
  user,
  usage,
  onPick,
  onClose,
}: {
  user?: { verified?: boolean } | null;
  usage?: StoryUsage | null;
  onPick: (choice: MenuChoice) => void;
  onClose: () => void;
}) {
  const [choice, setChoice] = useState<MenuChoice | null>(null);
  const isVerified = Boolean(user?.verified);

  return (
    <div className="flex h-full flex-col overflow-y-auto scrollbar-hide bg-[#050506]">
      {/* Header — compact: close, title, verified/quota pill */}
      <header className="flex shrink-0 items-center justify-between px-4 pb-1 pt-[max(var(--vanta-creation-safe-top),10px)]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close creation"
          className="grid h-11 w-11 place-items-center rounded-full text-[#8a8a8a] transition hover:bg-white/[0.06] hover:text-white"
        >
          <X size={19} />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <h1 className="text-[17px] font-bold leading-tight text-white">Create Status</h1>
          <p className="text-[10.5px] leading-tight text-white/40">Share your moment with the VANTA community</p>
        </div>
        {isVerified ? (
          <span className="flex shrink-0 items-center gap-1 rounded-full border border-theme-accent-base/40 bg-theme-accent-base/12 px-2.5 py-1 text-[10px] font-bold text-theme-accent-bright">
            <BadgeCheck size={11} />
            Unlimited
          </span>
        ) : usage ? (
          <span className="flex shrink-0 items-center gap-1 rounded-full border border-white/[0.12] bg-white/[0.05] px-2.5 py-1 text-[10px] font-semibold tabular-nums text-white/70">
            <Check size={11} className="text-theme-accent-bright" />
            {usage.used}/{usage.limit} today
          </span>
        ) : (
          <span className="grid h-11 w-11 place-items-center" aria-hidden="true" />
        )}
      </header>

      {/* Hero — layered Story cards, 24h motif */}
      <section className="shrink-0 px-5 pt-1.5">
        <HeroVisual />

        <div className="mt-4 text-center">
          <h2 className="text-[22px] font-extrabold tracking-tight text-white">Share Your Story</h2>
          <p className="mt-1 text-[10.5px] font-semibold uppercase tracking-[0.28em] text-theme-accent-bright">Moments · Thoughts · Vibes</p>
          <p className="mt-1.5 flex items-center justify-center gap-1.5 text-[11.5px] text-white/45">
            <Clock size={12} className="text-theme-accent-bright/80" aria-hidden="true" />
            It all disappears in 24 hours.
          </p>
        </div>
      </section>
{/* Choose Your Media */}
      <section className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-3" aria-label="Choose your media">
        <div className="mb-1 flex items-center gap-2">
          <span className="grid h-6 w-6 place-items-center rounded-lg bg-theme-accent-base/14 text-theme-accent-bright">
            <Sparkles size={13} />
          </span>
          <h3 className="text-[15px] font-bold text-white">Choose Your Media</h3>
        </div>
        <p className="text-[10.5px] leading-4 text-white/40">Select one or more files to create your status</p>

        <div className="mt-2.5 space-y-2.5">
          {CREATE_STATUS_CHOICES.map((card, index) => {
            const selected = choice === card.id;
            return (
              <motion.button
                key={card.id}
                type="button"
                onClick={() => setChoice(card.id)}
                aria-pressed={selected}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.06 + index * 0.05, duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
                className={cn(
                  'group flex min-h-[74px] w-full items-center gap-3 overflow-hidden rounded-2xl p-3 text-left transition active:scale-[0.99]',
                  selected
                    ? 'border-2 border-theme-accent-bright bg-white/[0.03] shadow-[0_0_22px_rgb(var(--theme-accent-base-rgb)/0.28)]'
                    : 'border border-white/[0.07] bg-white/[0.02] hover:border-white/[0.16] hover:bg-white/[0.05]'
                )}
              >
                <ChoiceTile card={card} selected={selected} />
                <span className="min-w-0 flex-1">
                  <span className={cn('block text-[15px] font-semibold', selected ? 'text-white' : 'text-[#e8e8e8]')}>
                    {card.id === 'media' && (
                      <span className="mr-1.5 rounded-full bg-theme-accent-base/15 px-1.5 py-px text-[8.5px] font-bold uppercase tracking-wide text-theme-accent-bright">
                        Multiple
                      </span>
                    )}
                    {card.label}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-tight text-white/45">{card.description}</span>
                </span>
                <span
                  aria-hidden="true"
                  className={cn(
                    'grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full border transition',
                    selected ? 'border-theme-accent-bright bg-theme-accent-base text-black' : 'border-white/[0.16] bg-transparent text-transparent'
                  )}
                >
                  <Check size={13} />
                </span>
              </motion.button>
            );
          })}
        </div>
      </section>

      {/* Next CTA — gold only when a choice is active */}
      <footer
        className="shrink-0 border-t border-white/[0.07] bg-[#0b0b0e]/95 px-4 pt-3"
        style={{ paddingBottom: 'calc(var(--vanta-creation-safe-bottom) + 16px)' }}
      >
        <button
          type="button"
          onClick={() => choice && onPick(choice)}
          disabled={!choice}
          aria-label="Continue with selected media type"
          className={cn(
            'flex h-[52px] w-full items-center justify-center gap-2 rounded-xl text-[15px] font-bold transition active:scale-[0.99]',
            choice ? 'bg-theme-accent-base text-black hover:bg-theme-accent-bright' : 'bg-white/[0.05] text-white/35 cursor-not-allowed'
          )}
        >
          {choice ? 'Next' : 'Pick how to share'}
          <ChevronRight size={17} className={choice ? '' : 'opacity-40'} />
        </button>
      </footer>
    </div>
  );
}
/**
 * Layered presentation-only Story/Status cards. Purely visual (gradients +
 * icons) — never real user content; it communicates the "Stories" concept.
 */
function HeroVisual() {
  return (
    <div className="relative mx-auto h-[196px] w-full max-w-[312px]" aria-hidden="true">
      {/* Back card — video-style story */}
      <div className="absolute -left-7 top-3 h-[168px] w-[104px] -rotate-[11deg] rounded-2xl border border-white/[0.07] bg-gradient-to-b from-[#171318] to-[#0a0a0c] shadow-[0_14px_40px_rgba(0,0,0,0.55)]">
        <div className="absolute inset-x-0 top-0 h-[58%] bg-gradient-to-b from-[#6b4a2b]/70 via-[#3a2a18]/60 to-transparent" />
        <span className="absolute bottom-2.5 left-2 grid h-6 w-6 place-items-center rounded-full bg-black/55 text-theme-accent-bright">
          <Video size={11} />
        </span>
        <span className="absolute right-2 top-2 h-4 w-4 rounded-full border-2 border-theme-accent-bright/50" />
      </div>

      {/* Back card — photo-style story */}
      <div className="absolute -right-7 top-4 h-[160px] w-[96px] rotate-[11deg] rounded-2xl border border-white/[0.07] bg-gradient-to-b from-[#15202b] to-[#0a0a0c] shadow-[0_14px_40px_rgba(0,0,0,0.55)]">
        <div className="absolute inset-x-0 top-0 h-[54%] bg-gradient-to-b from-[#2b4a6b]/60 to-transparent" />
        <span className="absolute bottom-2.5 left-2 grid h-6 w-6 place-items-center rounded-full bg-black/55 text-theme-accent-bright">
          <ImageIcon size={11} />
        </span>
      </div>

      {/* Center — your Story card */}
      <div className="relative mx-auto flex h-[176px] w-[116px] flex-col items-center justify-center rounded-[20px] border border-white/[0.1] bg-gradient-to-b from-[#241a0a] via-[#140f07] to-[#080806] shadow-[0_16px_44px_rgba(0,0,0,0.65)]">
        <span className="absolute inset-x-3 top-2 h-px rounded-full bg-white/[0.14]" />
        <div className="absolute left-2.5 top-3 grid h-[26px] w-[26px] place-items-center rounded-full border-[2.5px] border-theme-accent-bright/70 bg-[#161210]">
          <span className="h-2.5 w-2.5 rounded-full bg-theme-accent-bright" />
        </div>
        <span className="grid h-11 w-11 place-items-center rounded-2xl bg-theme-accent-base/18 text-theme-accent-bright">
          <Sparkles size={22} className="drop-shadow-[0_0_8px_rgb(var(--theme-accent-base-rgb)/0.55)]" />
        </span>
        <span className="mt-2 text-[10px] font-bold tracking-[0.08em] text-[#e8e0c8]">YOUR STATUS</span>
        <span className="flex items-center gap-1 text-[8.5px] font-semibold text-white/40">
          <span className="h-1 w-1 rounded-full bg-theme-accent-bright/80" />
          stories · moments
        </span>
        <span className="absolute bottom-2 right-2 flex items-center gap-1 rounded-full border border-theme-accent-base/45 bg-theme-accent-tint-deep/90 px-1.5 py-0.5 text-[8px] font-bold text-theme-accent-bright">
          <Clock size={7.5} />
          24h
        </span>
      </div>
    </div>
  );
}

/** Small visual tile for each "Choose Your Media" card. */
function ChoiceTile({ card, selected }: { card: MenuChoiceCard; selected: boolean }) {
  if (card.id === 'media') {
    // Mini stacked-photo tile communicating multi-select.
    return (
      <span
        className={cn(
          'grid h-12 w-12 shrink-0 place-items-center rounded-xl border transition',
          selected ? 'border-theme-accent-bright/70 bg-theme-accent-base/14' : 'border-white/[0.1] bg-white/[0.03]'
        )}
      >
        <span className="relative flex -space-x-2">
          <span className="h-7 w-5 rounded-[4px] bg-gradient-to-b from-[#8a6a3f] to-[#3a2a18]" />
          <span className="h-7 w-5 rounded-[4px] bg-gradient-to-b from-[#3f5a7a] to-[#15202b]">
            <Video size={10} className="m-auto text-[#e8d9a8]" />
          </span>
          <span className="grid h-7 w-5 place-items-center rounded-[4px] border border-dashed border-theme-accent-bright/60 bg-black/30 text-theme-accent-bright">
            <Plus size={12} />
          </span>
        </span>
      </span>
    );
  }
  if (card.id === 'media-camera') {
    return (
      <span
        className={cn(
          'grid h-12 w-12 shrink-0 place-items-center rounded-xl border transition',
          selected ? 'border-theme-accent-bright/70 bg-theme-accent-base/14 text-theme-accent-bright' : 'border-white/[0.1] bg-white/[0.03] text-white/70'
        )}
      >
        <Camera size={24} />
      </span>
    );
  }
  return (
    <span
      className={cn(
        'grid h-12 w-12 shrink-0 place-items-center rounded-xl border transition',
        selected ? 'border-theme-accent-bright/70 bg-theme-accent-base/14 text-theme-accent-bright' : 'border-white/[0.1] bg-white/[0.03] text-white/70'
      )}
    >
      <MessagesSquare size={23} />
    </span>
  );
}