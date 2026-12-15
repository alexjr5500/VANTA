'use client';

import { useEffect, useRef } from 'react';
import type { PointerEvent, MouseEvent, KeyboardEvent } from 'react';
import { ACCOUNT_HOLD_MS, shouldCancelAccountHold } from './accountSwitching';

/** Attach to the Profile navigation link only. A normal tap remains navigation. */
export function useAccountSwitchHold(onOpen: () => void, enabled: boolean) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ id: number; x: number; y: number } | null>(null);
  const held = useRef(false);
  const cancel = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
  };
  useEffect(() => {
    if (!enabled) { cancel(); held.current = false; }
    return cancel;
  }, [enabled]);
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (!enabled || event.button !== 0 || !event.isPrimary) return;
      cancel();
      held.current = false;
      start.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
      timer.current = setTimeout(() => {
        timer.current = null;
        held.current = true;
        onOpen();
      }, ACCOUNT_HOLD_MS);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (start.current?.id === event.pointerId && shouldCancelAccountHold(start.current.x, start.current.y, event.clientX, event.clientY)) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      if (!enabled) return;
      event.preventDefault();
      if (!held.current) { cancel(); held.current = true; onOpen(); }
    },
    onClickCapture: (event: MouseEvent<HTMLElement>) => {
      if (held.current) { held.current = false; event.preventDefault(); event.stopPropagation(); }
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (!enabled) return;
      held.current = false;
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) { event.preventDefault(); onOpen(); }
    },
  };
}
