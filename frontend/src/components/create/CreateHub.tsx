'use client';

import React from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { useContentCreation } from './ContentCreationContext';
import { GO_LIVE_ROUTE } from '@/lib/goLiveEntry';
import { CREATE_OPTION_SIZE, CREATE_WHEEL_ORIGIN as origin, CREATE_WHEEL_SIZE, CREATE_WHEEL_SLOTS as slots } from './createWheelGeometry';
import {
  ImagePlus,
  Clapperboard,
  Radio,
  X,
  Zap,
} from 'lucide-react';

interface CreateHubProps {
  open: boolean;
  onClose: () => void;
}

const creationOptions = [
  {
    id: 'post',
    icon: ImagePlus,
    label: 'Create Post',
  },
  {
    id: 'reel',
    icon: Clapperboard,
    label: 'Upload Reel',
  },
  {
    id: 'livestream',
    icon: Radio,
    label: 'Go Live',
  },
  {
    id: 'story',
    icon: Zap,
    label: 'Story',
  },
];

const backdropVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1 },
};

const ease: [number, number, number, number] = [0.22, 1, 0.36, 1];

export default function CreateHub({ open, onClose }: CreateHubProps) {
  const router = useRouter();
  const reduceMotion = useReducedMotion();
  const dialogRef = React.useRef<HTMLElement>(null);
  const dismiss = React.useCallback(() => {
    onClose();
    window.requestAnimationFrame(() => document.getElementById('vanta-create-trigger')?.focus({ preventScroll: true }));
  }, [onClose]);
  const { openPostModal, openStoryModal, openReelUploader } = useContentCreation();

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
        openReelUploader();
        break;
      case 'livestream':
        // Keep livestream creation on its dedicated pre-live screen.
        router.push(GO_LIVE_ROUTE);
        break;
    }
  };

  React.useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); dismiss(); }
      if (event.key === 'Tab') {
        const buttons = Array.from(dialogRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? []).filter(button => !button.disabled && button.getClientRects().length > 0);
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
    document.body.style.overflow = 'hidden';
    const frame = window.requestAnimationFrame(() => dialogRef.current?.querySelector<HTMLButtonElement>('[data-vanta-back-close]')?.focus({ preventScroll: true }));
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [dismiss, open]);

  return (
    <AnimatePresence>
      {open && (
        <React.Fragment key="create-wheel">
          <motion.button
            type="button"
            aria-label="Close create menu"
            tabIndex={-1}
            className="fixed inset-0 z-[var(--z-modal-backdrop)] cursor-default bg-black/60"
            variants={backdropVariants}
            transition={{ duration: reduceMotion ? 0 : 0.22 }}
            initial="hidden"
            animate="visible"
            exit="hidden"
            onClick={dismiss}
          />

          <motion.section
            ref={dialogRef}
            id="vanta-create-hub"
            role="dialog"
            aria-modal="true"
            aria-label="Create"
            className="vanta-create-wheel pointer-events-none fixed right-4 z-[var(--z-modal)]"
            style={{ width: CREATE_WHEEL_SIZE, height: CREATE_WHEEL_SIZE, bottom: 'calc(5.25rem + var(--vanta-native-safe-bottom, env(safe-area-inset-bottom, 0px)))' }}
            initial={false}
          >
            {/* Only the small decorative shape layer is filtered; labels and
                touch targets stay sharp and use the original theme tokens. */}
            {!reduceMotion && (
              <svg aria-hidden="true" width={CREATE_WHEEL_SIZE} height={CREATE_WHEEL_SIZE} viewBox={`0 0 ${CREATE_WHEEL_SIZE} ${CREATE_WHEEL_SIZE}`} className="pointer-events-none absolute inset-0 overflow-visible">
                <defs>
                  <filter id="vanta-create-goo" x="-20%" y="-20%" width="140%" height="140%" colorInterpolationFilters="sRGB">
                    <feGaussianBlur in="SourceGraphic" stdDeviation="6" result="blur" />
                    <feColorMatrix in="blur" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -7" />
                  </filter>
                </defs>
                <motion.g filter="url(#vanta-create-goo)" fill="var(--header-surface)" initial={{ opacity: 1 }} animate={{ opacity: 0 }} exit={{ opacity: 1 }} transition={{ duration: 0.32 }}>
                  <circle cx={origin.x} cy={origin.y} r="26" />
                  {slots.map((slot, i) => (
                    <motion.circle key={i} cx={origin.x} cy={origin.y} r="26"
                      animate={{ cx: slot.x, cy: slot.y, r: 34 }}
                      exit={{ cx: origin.x, cy: origin.y, r: 26 }}
                      transition={{ duration: 0.3, ease, delay: i * 0.012 }} />
                  ))}
                </motion.g>
              </svg>
            )}
            <motion.button type="button" onClick={dismiss} data-vanta-back-close aria-label="Close create menu"
              className="vanta-floating-action vanta-create-wheel-trigger pointer-events-auto absolute bottom-0 right-0 grid place-items-center"
              initial={reduceMotion ? false : { rotate: -90 }} animate={{ rotate: 0 }} exit={reduceMotion ? { opacity: 0 } : { rotate: 90, opacity: 0 }}
              transition={{ duration: reduceMotion ? 0 : 0.25 }}>
              <X size={25} strokeWidth={2.2} />
            </motion.button>
            {creationOptions.map((option, i) => {
              const Icon = option.icon;
              const slot = slots[i];
              return (
                <motion.button key={option.id} type="button" onClick={() => handleSelect(option)}
                  aria-label={option.label}
                  style={{ left: slot.x - CREATE_OPTION_SIZE / 2, top: slot.y - CREATE_OPTION_SIZE / 2, width: CREATE_OPTION_SIZE, height: CREATE_OPTION_SIZE }}
                  initial={reduceMotion ? false : { x: origin.x - slot.x, y: origin.y - slot.y, scale: 0.45, opacity: 0 }}
                  animate={{ x: 0, y: 0, scale: 1, opacity: 1 }}
                  exit={reduceMotion ? { opacity: 0 } : { x: origin.x - slot.x, y: origin.y - slot.y, scale: 0.45, opacity: 0 }}
                  transition={{ duration: reduceMotion ? 0 : 0.28, ease, delay: reduceMotion ? 0 : i * 0.015 }}
                  className={cn(
                    'pointer-events-auto absolute flex flex-col items-center justify-center gap-1 rounded-full border text-center',
                    'border-[var(--gold-border)] bg-[var(--header-surface)] text-[var(--vanta-gold)]',
                    'hover:bg-[var(--surface-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--vanta-gold)]'
                  )}>
                  <Icon size={20} strokeWidth={1.9} aria-hidden="true" />
                  <span className="max-w-[62px] text-[10px] font-semibold leading-tight text-[var(--text-primary)]">{option.label}</span>
                </motion.button>
              );
            })}
          </motion.section>
        </React.Fragment>
      )}
    </AnimatePresence>
  );
}
