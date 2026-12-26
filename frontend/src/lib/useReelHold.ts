import { useEffect, useRef, type PointerEvent } from 'react';

export function useReelHold(active: boolean, open: () => void) {
  const timer = useRef<number>();
  const origin = useRef<{ x: number; y: number }>();
  const consumed = useRef(false);
  const cancel = () => {
    window.clearTimeout(timer.current);
    origin.current = undefined;
  };
  useEffect(() => cancel, [active]);
  return {
    onPointerDownCapture(event: PointerEvent) {
      cancel();
      consumed.current = false;
      if (!active || !event.isPrimary || event.button !== 0) return;
      origin.current = { x: event.clientX, y: event.clientY };
      timer.current = window.setTimeout(() => {
        cancel();
        consumed.current = true;
        navigator.vibrate?.(8);
        open();
      }, 500);
    },
    onPointerMoveCapture(event: PointerEvent) {
      const start = origin.current;
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 14) cancel();
    },
    onPointerUpCapture: cancel,
    onPointerCancelCapture: cancel,
    onPointerLeave: cancel,
    onContextMenu(event: React.MouseEvent) { event.preventDefault(); },
    onClickCapture(event: React.MouseEvent) {
      if (consumed.current) { event.preventDefault(); event.stopPropagation(); consumed.current = false; }
    },
  };
}
