'use client';

import { useRef, useState } from 'react';
import { ArrowLeft, Bold, Italic, Strikethrough, Undo2, Redo2, Send, Paperclip, Link2 } from 'lucide-react';
import { channelPreviewHref, type ChannelPreviewMode } from '@/lib/linkify';
import { ChannelLinkStrip } from './ChannelLinkPreviewEditor';

export default function ChannelPostEditor({ text, onChange, mode, onRemovePreview, onOpenPreview, onSend, onClose, onAttachment, hasAttachments, busy }: { text: string; onChange: (text: string)=>void; mode: ChannelPreviewMode; onRemovePreview: ()=>void; onOpenPreview: ()=>void; onSend: ()=>void; onClose: ()=>void; onAttachment: ()=>void; hasAttachments: boolean; busy: boolean }) {
  const setText = onChange;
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
  return <section role="dialog" aria-modal="true" aria-label="Full-screen post editor" className="vanta-channel-reference-overlay fixed inset-0 z-[100] flex h-[var(--chat-viewport-height,100dvh)] flex-col bg-[var(--background)] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-[var(--text-primary)]">
    <header className="flex shrink-0 items-center gap-1 px-2 py-2">
      <button type="button" aria-label="Back to composer" className={controls+' mr-auto'} onClick={onClose}><ArrowLeft size={22}/></button>
      <button type="button" className={controls} disabled={!history.length} onPointerDown={e=>e.preventDefault()} onClick={undo} aria-label="Undo"><Undo2 size={21}/></button>
      <button type="button" className={controls} disabled={!future.length} onPointerDown={e=>e.preventDefault()} onClick={redo} aria-label="Redo"><Redo2 size={21}/></button>
    </header>
    <textarea ref={input} value={text} onChange={e=>change(e.target.value)} autoFocus aria-label="Post text" placeholder="Write a channel post…" className="min-h-0 w-full flex-1 resize-none border-0 bg-transparent px-4 py-2 text-base leading-relaxed outline-none" />
    <div className="shrink-0 bg-[var(--surface)]">
      <ChannelLinkStrip text={text} mode={mode} onOpen={onOpenPreview} onRemove={onRemovePreview}/>
      <div className="flex items-center gap-1 px-2 py-1" aria-label="Text formatting">
        <div className="flex min-w-0 flex-1 items-center overflow-x-auto">
          <button type="button" className={controls+' shrink-0'} onPointerDown={e=>e.preventDefault()} onClick={()=>format('**')} aria-label="Bold"><Bold size={19}/></button>
          <button type="button" className={controls+' shrink-0'} onPointerDown={e=>e.preventDefault()} onClick={()=>format('_')} aria-label="Italic"><Italic size={19}/></button>
          <button type="button" className={controls+' shrink-0'} onPointerDown={e=>e.preventDefault()} onClick={()=>format('~~')} aria-label="Strikethrough"><Strikethrough size={19}/></button>
          {mode === 'off' && channelPreviewHref(text) && <button type="button" className={controls+' shrink-0'} onClick={onOpenPreview} aria-label="Restore link preview"><Link2 size={19}/></button>}
          <button type="button" className={controls+' shrink-0'} onClick={onAttachment} aria-label="Add attachment"><Paperclip size={21}/></button>
        </div>
        <button type="button" disabled={busy||(!text.trim()&&!hasAttachments)} onClick={onSend} className="vanta-channel-reference-send grid h-11 w-11 shrink-0 place-items-center rounded-full disabled:opacity-40" aria-label="Publish post"><Send size={20}/></button>
      </div>
    </div>
  </section>;
}
