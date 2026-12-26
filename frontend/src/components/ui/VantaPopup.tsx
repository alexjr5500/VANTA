'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

/** VANTA-styled modal, shared by the composer, gallery and sharing surfaces. */
export default function VantaPopup({ title, onClose, children, placement, originMenu }: { originMenu?: boolean; placement?: 'bottom'; title: string; onClose: () => void; children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const titleId = useId();
  useEffect(() => { setMounted(true); }, []);
  useEffect(() => {
    if (!mounted) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = panel.current;
    root?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') { event.preventDefault(); close.current(); return; }
      if (event.key !== 'Tab' || !root) return;
      const focusable = Array.from(root.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input:not([disabled]),[tabindex="0"]'));
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (!first || !last) { event.preventDefault(); return; }
      if (event.shiftKey && (document.activeElement === first || !root.contains(document.activeElement) || document.activeElement === root)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    const onBack = (event: Event) => { if (!event.defaultPrevented) { event.preventDefault(); close.current(); } };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('vanta-native-back', onBack, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('vanta-native-back', onBack, true);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [mounted]);
  if (!mounted) return null;
  return createPortal(
    <div data-vanta-popup className="fixed inset-0 z-[9999] flex items-center justify-center overflow-y-auto overscroll-contain p-4 pt-[max(16px,var(--vanta-edge-safe-top,env(safe-area-inset-top)))] pb-[max(16px,var(--vanta-visible-safe-bottom,env(safe-area-inset-bottom)))]">
      <button type="button" className="fixed inset-0 bg-black/65 backdrop-blur-[2px]" aria-label="Dismiss popup" tabIndex={-1} onClick={onClose}/>
      <section data-vanta-origin-menu={originMenu ? "" : undefined} style={placement === 'bottom' ? { marginTop: 'auto', marginBottom: 0 } : undefined} ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="relative my-auto max-h-[calc(var(--vanta-vh,100dvh)-48px)] w-full max-w-sm overflow-y-auto rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-4 text-[var(--text-primary)] shadow-2xl outline-none">
        <header className="mb-3 flex items-center justify-between gap-3">
          <h2 id={titleId} className="min-w-0 break-words text-base font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"><X size={20}/></button>
        </header>
        {children}
      </section>
    </div>, document.body);
}
