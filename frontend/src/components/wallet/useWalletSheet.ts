'use client';

import { useDragControls, useReducedMotion, type PanInfo } from 'framer-motion';
import { useLayoutEffect, useRef, type PointerEvent } from 'react';
import { shouldDismissWalletSheet } from './walletSheetGesture';

/** Motion is handle-only so vertical form scrolling and input selection stay native.
 * A locked financial dialog must never be dismissible through a gesture. */
export function useWalletSheet(onClose: () => void, locked = false) {
  const controls = useDragControls();
  const reducedMotion = useReducedMotion();
  const latest = useRef({ onClose, locked });
  useLayoutEffect(() => { latest.current = { onClose, locked }; }, [onClose, locked]);

  const enabled = !locked && !reducedMotion;
  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (enabled && !latest.current.locked && event.isPrimary && event.button === 0) {
      controls.start(event);
    }
  };
  const end = (_event: MouseEvent | TouchEvent | globalThis.PointerEvent, info: PanInfo) => {
    if (shouldDismissWalletSheet(info.offset.y, info.velocity.y, latest.current.locked || !!reducedMotion)) {
      latest.current.onClose();
    }
  };
  return {
    enabled,
    start,
    motionProps: {
      initial: { opacity: 0, y: reducedMotion ? 0 : '100%' },
      animate: { opacity: 1, y: 0 },
      exit: { opacity: 0, y: reducedMotion ? 0 : '100%' },
      transition: { duration: reducedMotion ? 0 : 0.32, ease: [0.16, 1, 0.3, 1] as [number, number, number, number] },
      drag: enabled ? 'y' as const : false as const,
      dragListener: false,
      dragControls: controls,
      dragConstraints: { top: 0, bottom: 0 },
      dragElastic: { top: 0, bottom: 0.65 },
      dragSnapToOrigin: true,
      dragMomentum: false,
      onDragEnd: end,
    },
  };
}
