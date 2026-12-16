'use client';

import React from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useContentCreation } from './ContentCreationContext';
import { GO_LIVE_ROUTE } from '@/lib/goLiveEntry';
import { ImagePlus, Clapperboard, Radio, X, Zap, Plus } from 'lucide-react';

interface CreateHubProps {
  open: boolean;
  onClose: () => void;
}

const creationOptions = [
  { id: 'post', icon: ImagePlus, label: 'Create Post' },
  { id: 'reel', icon: Clapperboard, label: 'Upload Reel' },
  { id: 'livestream', icon: Radio, label: 'Go Live' },
  { id: 'story', icon: Zap, label: 'Story' },
] as const;

// A quarter wheel whose pivot is the exact centre of the existing 52px FAB.
const pivot = 300;
const radius = 296;
const innerRadius = 42;
const sectorAngle = 90 / creationOptions.length;
const point = (r: number, degrees: number) => {
  const angle = degrees * Math.PI / 180;
  return [pivot - r * Math.cos(angle), pivot - r * Math.sin(angle)];
};
function sectorPath(index: number) {
  const start = index * sectorAngle;
  const end = (index + 1) * sectorAngle;
  const a = point(radius, start);
  const b = point(radius, end);
  const c = point(innerRadius, end);
  const d = point(innerRadius, start);
  return `M ${a.join(' ')} A ${radius} ${radius} 0 0 1 ${b.join(' ')} L ${c.join(' ')} A ${innerRadius} ${innerRadius} 0 0 0 ${d.join(' ')} Z`;
}

export default function CreateHub({ open, onClose }: CreateHubProps) {
  const router = useRouter();
  const reduceMotion = useReducedMotion();
  const { openPostModal, openStoryModal, openReelUploader } = useContentCreation();
  const dialogRef = React.useRef<HTMLElement>(null);
  const triggerRef = React.useRef<HTMLElement | null>(null);

  const dismiss = React.useCallback(() => {
    onClose();
    triggerRef.current?.focus({ preventScroll: true });
  }, [onClose]);

  const handleSelect = (option: typeof creationOptions[number]) => {
    onClose();

    switch (option.id) {
      case 'post':
        openPostModal();
        break;
      case 'story':
        openStoryModal();
        break;
      case 'reel':
        // Keep the native file picker synchronous with the original tap.
        openReelUploader();
        break;
      case 'livestream':
        router.push(GO_LIVE_ROUTE);
        break;
    }
  };

  React.useEffect(() => {
    if (!open) return;
    triggerRef.current = document.getElementById('vanta-create-trigger');
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const frame = window.requestAnimationFrame(() => {
      dialogRef.current?.querySelector<HTMLButtonElement>('[data-create-pivot]')?.focus({ preventScroll: true });
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        dismiss();
      }
      if (event.key === 'Tab') {
        const buttons = Array.from(dialogRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])
          .filter(button => !button.disabled && button.getClientRects().length > 0);
        if (!buttons.length) return;
        const first = buttons[0];
        const last = buttons[buttons.length - 1];
        const active = document.activeElement;
        if (!dialogRef.current?.contains(active) || (event.shiftKey && active === first) || (!event.shiftKey && active === last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [dismiss, open]);

  const optionContent = (option: typeof creationOptions[number]) => {
    const Icon = option.icon;
    return (
      <>
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-white/[0.06] bg-[#171f29] text-[var(--vanta-gold-bright)]">
          <Icon size={18} strokeWidth={1.9} />
        </span>
        <span className="text-center text-[11px] font-semibold leading-tight text-white">{option.label}</span>
      </>
    );
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.button
            type="button"
            aria-label="Close create menu"
            tabIndex={-1}
            className="fixed inset-0 z-[var(--z-modal-backdrop)] cursor-default bg-black/35 backdrop-blur-[1px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.18 }}
            onClick={dismiss}
          />

          <motion.section
            ref={dialogRef}
            id="vanta-create-hub"
            role="dialog"
            aria-modal="true"
            aria-label="Create"
            className="pointer-events-none fixed right-[42px] z-[var(--z-modal)] h-0 w-0"
            style={{ bottom: 'calc(5.25rem + 26px + var(--vanta-native-safe-bottom, env(safe-area-inset-bottom)))' }}
            initial={{ opacity: 1 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.18 }}
          >
            <motion.div
              className="absolute bottom-0 right-0 origin-bottom-right [@media(max-height:420px)]:hidden"
              style={{
                width: 'min(244px, 64vw, calc(var(--vanta-vh, 100dvh) - 124px - var(--vanta-native-safe-bottom, env(safe-area-inset-bottom))))',
                aspectRatio: '1',
              }}
              initial={reduceMotion ? false : { scale: 0.08, rotate: 18, opacity: 0 }}
              animate={{ scale: 1, rotate: 0, opacity: 1 }}
              exit={reduceMotion ? { opacity: 0 } : { scale: 0.08, rotate: 18, opacity: 0 }}
              transition={reduceMotion ? { duration: 0 } : { duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            >
              <svg aria-hidden="true" className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 300 300">
                {creationOptions.map((option, index) => (
                  <path
                    key={option.id}
                    d={sectorPath(index)}
                    fill={index % 2 === 0 ? '#242d38' : '#29323e'}
                    fillOpacity="0.98"
                    stroke="#ffffff"
                    strokeOpacity="0.055"
                    strokeWidth="0.8"
                  />
                ))}
              </svg>
              {creationOptions.map((option, index) => {
                const [x, y] = point(240, (index + 0.5) * sectorAngle);
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => handleSelect(option)}
                    style={{ left: `${x / 3}%`, top: `${y / 3}%` }}
                    className="pointer-events-auto absolute flex min-h-[54px] w-[68px] -translate-x-1/2 -translate-y-1/2 touch-manipulation flex-col items-center justify-center gap-0.5 rounded-xl hover:bg-white/[0.07] active:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--active-border)]"
                  >
                    {optionContent(option)}
                  </button>
                );
              })}
            </motion.div>

            {/* Keep every action reachable on short landscape screens. */}
            <div className="pointer-events-auto absolute bottom-9 right-0 hidden w-[min(260px,calc(100vw-64px))] grid-cols-2 gap-1 rounded-2xl border border-white/[0.08] bg-[#1F2630] p-2 [@media(max-height:420px)]:grid">
              {creationOptions.map(option => (
                <button key={option.id} type="button" onClick={() => handleSelect(option)} className="flex min-h-[64px] items-center justify-center gap-1 rounded-xl hover:bg-white/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--active-border)]">
                  {optionContent(option)}
                </button>
              ))}
            </div>

            <button
              type="button"
              data-create-pivot
              onClick={dismiss}
              aria-label="Close create wheel"
              className="pointer-events-auto absolute left-0 top-0 grid h-[52px] w-[52px] -translate-x-1/2 -translate-y-1/2 touch-manipulation place-items-center rounded-full border border-[var(--active-border)] bg-[#1F2630] text-[var(--vanta-gold-bright)] hover:bg-[#293442] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--active-border)]"
            >
              <Plus size={25} strokeWidth={2.5} />
            </button>
            <button
              type="button"
              data-vanta-back-close
              onClick={dismiss}
              aria-label="Close"
              className="pointer-events-auto absolute left-0 top-[38px] grid h-11 w-11 -translate-x-1/2 touch-manipulation place-items-center rounded-full border border-white/[0.08] bg-[#1F2630] text-white/90 hover:bg-[#293442] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--active-border)]"
            >
              <X size={21} />
            </button>
          </motion.section>
        </>
      )}
    </AnimatePresence>
  );
}
