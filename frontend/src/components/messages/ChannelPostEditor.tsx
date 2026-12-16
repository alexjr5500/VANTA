'use client';

import { useRef, useState } from 'react';
import { ArrowLeft, Bold, Italic, Strikethrough, Undo2, Redo2 } from 'lucide-react';
import { ChannelCaption, ChannelLinkCard, type ChannelPreviewMode } from '@/lib/linkify';

export default function ChannelPostEditor({ initialText, mode, onMode, onDone, onClose }: { initialText: string; mode: ChannelPreviewMode; onMode: (value: ChannelPreviewMode) => void; onDone: (text: string) => void; onClose: () => void }) {
  const [text, setText] = useState(initialText);
  const [history, setHistory] = useState<string[]>([]);
  const [future, setFuture] = useState<string[]>([]);
  const input = useRef<HTMLTextAreaElement>(null);
  const change = (next: string) => {
    if (next === text) return;
    setHistory(old => [...old.slice(-99), text]);
    setFuture([]);
    setText(next);
  };
  const undo = () => {
    if (!history.length) return;
    setFuture(old => [text, ...old]);
    setText(history[history.length - 1]);
    setHistory(old => old.slice(0,-1));
  };
  const redo = () => {
    if (!future.length) return;
    setHistory(old => [...old, text]);
    setText(future[0]);
    setFuture(old => old.slice(1));
  };
  const format = (mark: string) => {
    const el = input.current;
    if (!el) return;
    const start = el.selectionStart, end = el.selectionEnd;
    if (start === end) return;
    change(text.slice(0,start) + mark + text.slice(start,end) + mark + text.slice(end));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start+mark.length,end+mark.length); });
  };
  const controls = 'grid h-11 w-11 place-items-center rounded-lg text-[var(--text-primary)] disabled:opacity-30';
  return <section role="dialog" aria-modal="true" aria-label="Full-screen post editor" className="fixed inset-0 z-[100] flex h-[var(--chat-viewport-height,100dvh)] flex-col bg-[var(--background)] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-[var(--text-primary)]">
    <header className="flex shrink-0 items-center justify-between border-b border-[#d6a83f]/20 p-3">
      <button type="button" aria-label="Cancel editor" className={controls} onClick={onClose}><ArrowLeft size={22}/></button>
      <h2 className="font-semibold">Edit post</h2>
      <button type="button" onClick={() => onDone(text)} className="min-h-11 rounded-full bg-[#d6a83f] px-5 font-semibold text-[#171b20]">Done</button>
    </header>
    <div className="flex shrink-0 items-center gap-1 border-b border-[#d6a83f]/20 px-3" aria-label="Text formatting">
      <button type="button" className={controls} onPointerDown={e=>e.preventDefault()} onClick={()=>format('**')} aria-label="Bold"><Bold size={19}/></button>
      <button type="button" className={controls} onPointerDown={e=>e.preventDefault()} onClick={()=>format('_')} aria-label="Italic"><Italic size={19}/></button>
      <button type="button" className={controls} onPointerDown={e=>e.preventDefault()} onClick={()=>format('~~')} aria-label="Strikethrough"><Strikethrough size={19}/></button>
      <button type="button" className={controls} disabled={!history.length} onClick={undo} aria-label="Undo"><Undo2 size={19}/></button>
      <button type="button" className={controls} disabled={!future.length} onClick={redo} aria-label="Redo"><Redo2 size={19}/></button>
    </div>
    <p className="px-4 pt-2 text-xs text-[var(--text-secondary)]">Select text to format it. Preview shows the published appearance.</p>
    <textarea ref={input} value={text} onChange={e=>change(e.target.value)} autoFocus aria-label="Post text" placeholder="Write a channel post…" className="min-h-32 flex-1 resize-none bg-transparent p-4 text-base leading-relaxed outline-none" />
    <div className="max-h-[35dvh] shrink-0 overflow-y-auto border-t border-[#d6a83f]/20 p-3">
      {mode.startsWith('above') && <ChannelLinkCard text={text} draft mode={mode} onMode={onMode}/>}
      <div className="whitespace-pre-wrap break-words text-sm"><ChannelCaption text={text}/></div>
      {!mode.startsWith('above') && <ChannelLinkCard text={text} draft mode={mode} onMode={onMode}/>}
    </div>
  </section>;
}
