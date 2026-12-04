'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';

export default function HostLiveChatHistory({ lines }: { lines: { id: string; body: ReactNode }[] }) {
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [atLatest, setAtLatest] = useState(true);
  useEffect(() => {
    const el = scroll.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [lines]);
  const latest = () => {
    follow.current = true;
    setAtLatest(true);
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  };
  return (
    <div className="mt-2 flex min-h-0 flex-col gap-2">
      <div ref={scroll} onScroll={() => {
        const el = scroll.current;
        if (!el) return;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
        setAtLatest(follow.current);
      }} className="max-h-[min(48dvh,360px)] min-h-0 space-y-2 overflow-y-auto overscroll-contain rounded-xl bg-black/35 p-3" aria-label="Live chat history" tabIndex={0}>
        {lines.length ? lines.map(line => <div key={line.id} className="break-words text-sm leading-relaxed [overflow-wrap:anywhere]">{line.body}</div>) : <p className="text-sm text-white/50">No messages yet.</p>}
      </div>
      {!atLatest && <button type="button" onClick={latest} className="self-end rounded-full border border-white/15 bg-black/60 px-3 py-2 text-xs font-semibold text-white">Latest messages ↓</button>}
    </div>
  );
}
