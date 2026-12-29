'use client';

import type { CSSProperties } from 'react';
import { createFrameCoalescer, viewportChanged } from './viewportScheduling';
import { calculateViewportGeometry } from './viewportGeometry';
import { calculateKeyboardVisibility, type KeyboardVisibility } from './keyboardVisibility';

/**
 * VANTA global visual-viewport / mobile-keyboard helper.
 * Only treat viewport reduction as keyboard space while an editable control is
 * focused. Android WebViews may report system-bar/edge-to-edge differences
 * when the keyboard is closed; those must not move fixed app chrome.
 */

export type VisualViewportState = {
  height: number;
  offsetTop: number;
  keyboard: number;
  open: boolean;
};

const DEFAULTS: VisualViewportState = { height: 0, offsetTop: 0, keyboard: 0, open: false };
let current: VisualViewportState = { ...DEFAULTS };
let mounted = false;
let keyboardVisibility: KeyboardVisibility = { restingHeight: 0, width: 0, visible: false };

function hasEditableFocus(): boolean {
  if (typeof document === 'undefined') return false;
  const active = document.activeElement;
  if (!active) return false;
  if (active instanceof HTMLElement && active.isContentEditable) return true;
  if (!(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) return false;
  if (active.disabled || active.readOnly || active.inputMode === 'none') return false;
  if (active instanceof HTMLInputElement && !['text', 'search', 'tel', 'url', 'email', 'password', 'number'].includes(active.type)) return false;
  return true;
}

function readState(): VisualViewportState {
  if (typeof window === 'undefined') return { ...DEFAULTS };
  const vv = window.visualViewport;
  return calculateViewportGeometry({ layoutHeight: window.innerHeight, visualHeight: vv?.height, offsetTop: vv?.offsetTop, scale: vv?.scale, editable: hasEditableFocus(), wasOpen: current.open });
}

function applyToRoot(state: VisualViewportState): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--vanta-vh', `${state.height}px`);
  root.style.setProperty('--vanta-vh-offset', `${state.offsetTop}px`);
  root.style.setProperty('--vanta-kb', `${state.keyboard}px`);
  // A keyboard covers the system bottom inset; it is not additional space.
  root.style.setProperty('--vanta-safe-bottom', `max(var(--vanta-edge-safe-bottom, env(safe-area-inset-bottom, 0px)), ${state.keyboard}px)`);
  root.classList.toggle('vanta-keyboard-overlap', state.open);
  root.style.setProperty('--vanta-visible-safe-bottom', state.open ? '0px' : 'var(--vanta-edge-safe-bottom, env(safe-area-inset-bottom, 0px))');
}

function sync(force = false): void {
  const next = readState();
  const wasVisible = keyboardVisibility.visible;
  keyboardVisibility = calculateKeyboardVisibility(keyboardVisibility, {
    height: window.innerHeight, width: window.innerWidth, editable: hasEditableFocus(),
    overlap: next.open, scale: window.visualViewport?.scale,
  });
  document.documentElement.classList.toggle('vanta-keyboard-visible', keyboardVisibility.visible);
  if (!force && !viewportChanged(current, next) && wasVisible === keyboardVisibility.visible) return;
  current = next;
  applyToRoot(current);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<VisualViewportState>('vanta:viewport', { detail: current }));
  }
}

export function mountVisualViewport(): () => void {
  if (typeof window === 'undefined' || mounted) return () => undefined;
  mounted = true;
  const vv = window.visualViewport;
  const scheduler = createFrameCoalescer(
    callback => window.requestAnimationFrame(callback),
    handle => window.cancelAnimationFrame(handle),
    () => sync(),
  );
  const onChange = scheduler.schedule;
  // Initial variables must exist before keyboard-dependent layout is rendered.
  sync(true);
  vv?.addEventListener('resize', onChange);
  vv?.addEventListener('scroll', onChange);
  window.addEventListener('resize', onChange);
  document.addEventListener('focusin', onChange);
  document.addEventListener('focusout', onChange);
  window.addEventListener('pageshow', onChange);
  document.addEventListener('visibilitychange', onChange);
  return () => {
    vv?.removeEventListener('resize', onChange);
    vv?.removeEventListener('scroll', onChange);
    window.removeEventListener('resize', onChange);
    document.removeEventListener('focusin', onChange);
    document.removeEventListener('focusout', onChange);
    window.removeEventListener('pageshow', onChange);
    document.removeEventListener('visibilitychange', onChange);
    scheduler.dispose();
    mounted = false;
    current = { ...DEFAULTS };
    keyboardVisibility = { restingHeight: 0, width: 0, visible: false };
    const root = document.documentElement;
    for (const key of ['--vanta-vh', '--vanta-vh-offset', '--vanta-kb', '--vanta-safe-bottom', '--vanta-visible-safe-bottom']) root.style.removeProperty(key);
    root.classList.remove('vanta-keyboard-overlap', 'vanta-keyboard-visible');
  };
}

export function getVisualViewportState(): VisualViewportState {
  return { ...current };
}

export function keyboardStyle(state: VisualViewportState): CSSProperties {
  return { bottom: `max(var(--vanta-edge-safe-bottom, env(safe-area-inset-bottom, 0px)), ${state.keyboard}px)` };
}
