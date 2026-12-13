'use client';

import { useEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { getVisualViewportState } from './visualViewport';

export function isEditableTarget(target: Element | null): boolean {
  return target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement ||
    (target instanceof HTMLElement && target.isContentEditable);
}

/** Only one initial focus attempt per opening. No delayed retry or focus on
 * viewport resize, content updates, manual blur, or keyboard dismissal. */
export function useInitialComposerFocus(ref: RefObject<HTMLTextAreaElement | null>, open: boolean, eligible = true): void {
  const attempted = useRef(false);
  useEffect(() => {
    if (!open) { attempted.current = false; return; }
    if (attempted.current) return;
    attempted.current = true;
    const input = ref.current;
    if (!eligible || !input || !input.isConnected || input.disabled || input.readOnly) return;
    const active = document.activeElement;
    if (active === input || isEditableTarget(active) || input.closest('[role="dialog"]')?.contains(active)) return;
    input.focus({ preventScroll: true });
  }, [open, eligible, ref]);
}

/** Keep an already focused editor focused during pointer-driven formatting,
 * but allow keyboard navigation and ordinary focus when no editor is active. */
export function preserveComposerFocus(event: PointerEvent<HTMLElement>, input: HTMLTextAreaElement | null): void {
  if (event.isPrimary && event.button === 0 && input && document.activeElement === input) event.preventDefault();
}

/** Only consume Back/Escape when an actual overlapping software keyboard is
 * reported for a focused creation field. Android adjustResize is handled by
 * the native IME; never infer a keyboard merely from a focused text field. */
export function dismissComposerKeyboard(): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !isEditableTarget(active) ||
      !active.closest('.vanta-creation-viewport') || !getVisualViewportState().open) return false;
  active.blur();
  return true;
}
