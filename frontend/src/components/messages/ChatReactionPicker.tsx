'use client';

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { placeReactionPicker, type ReactionPosition } from '@/lib/chatReactionPlacement';

type Props = {
  messageId: string;
  own: boolean;
  channel?: boolean;
  reactions: readonly string[];
  activeReactions: readonly string[];
  viewportRef: RefObject<HTMLDivElement>;
  contentRef: RefObject<HTMLDivElement>;
  onReact: (reaction: string) => Promise<boolean>;
  onSuccess: () => void;
};

/** Sibling of the history scroller, not a child of the selected checkbox row.
 * It therefore neither changes history height nor inherits pointer blocking. */
export default function ChatReactionPicker({ messageId, own, channel = false, reactions, activeReactions, viewportRef, contentRef, onReact, onSuccess }: Props) {
  const pickerRef = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [position, setPosition] = useState<ReactionPosition | null>(null);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const picker = pickerRef.current;
    const row = document.getElementById(`message-${messageId}`);
    const anchor = row?.querySelector<HTMLElement>('[data-chat-reaction-anchor]') ?? row;
    if (!viewport || !picker || !anchor || !viewport.contains(anchor)) return;
    let frame: number | null = null;
    const update = () => {
      frame = null;
      const bounds = viewport.getBoundingClientRect();
      const rect = anchor.getBoundingClientRect();
      const next = placeReactionPicker(bounds, rect, picker.offsetWidth, picker.offsetHeight, own);
      setPosition(old => old?.top === next?.top && old?.left === next?.left && old?.side === next?.side ? old : next);
    };
    const schedule = () => { if (frame === null) frame = window.requestAnimationFrame(update); };
    update();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    observer?.observe(viewport);
    observer?.observe(anchor);
    observer?.observe(picker);
    if (contentRef.current) observer?.observe(contentRef.current);
    viewport.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    window.addEventListener('vanta:viewport', schedule);
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      observer?.disconnect();
      viewport.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('vanta:viewport', schedule);
    };
  }, [messageId, own, expanded, viewportRef, contentRef]);

  const choose = async (reaction: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      if (await onReact(reaction) && mounted.current) onSuccess();
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const shown = expanded ? reactions : reactions.slice(0, 6);
  return (
    <div ref={pickerRef} role="group" aria-label="Message reactions" aria-busy={busy}
      className={`vanta-chat-reaction-picker absolute z-30 overflow-y-auto overscroll-contain border p-1 ${channel ? 'rounded-full shadow-none' : 'rounded-3xl shadow-xl'}`}
      style={{ top: position?.top ?? 8, left: position?.left ?? 8, visibility: position ? 'visible' : 'hidden', pointerEvents: position ? 'auto' : 'none' }}
      data-side={position?.side}>
      <div className={channel && !expanded ? "flex items-center justify-center gap-0.5" : "grid grid-cols-7 gap-0.5"}>
        {shown.map(reaction => (
          <button key={reaction} type="button" disabled={busy} aria-label={`${activeReactions.includes(reaction) ? 'Remove reaction' : 'React with'} ${reaction}`}
            aria-pressed={activeReactions.includes(reaction)}
            onClick={() => void choose(reaction)}
            className="vanta-chat-reaction-option grid min-h-11 min-w-0 flex-1 place-items-center rounded-full text-xl disabled:opacity-60">
            {reaction}
          </button>
        ))}
        {reactions.length > 6 && (
          <button type="button" disabled={busy} aria-label={expanded ? 'Show fewer reactions' : 'More reactions'} aria-expanded={expanded}
            onClick={() => setExpanded(value => !value)}
            className="vanta-chat-reaction-option grid min-h-11 min-w-0 flex-1 place-items-center rounded-full">
            {expanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          </button>
        )}
      </div>
    </div>
  );
}
