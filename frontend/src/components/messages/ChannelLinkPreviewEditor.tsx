'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft, Link2, X, ArrowUpToLine, ArrowDownToLine, Minimize2, Maximize2, CheckCircle2, Trash2 } from 'lucide-react';
import { ChannelCaption, ChannelLinkCard, channelPreviewHref, type ChannelPreviewMode } from '@/lib/linkify';
import LinkPreviewContent from '@/components/social/LinkPreviewContent';

export function ChannelLinkStrip({ text, mode, onOpen, onRemove }: { text: string; mode: ChannelPreviewMode; onOpen: () => void; onRemove: () => void }) {
  const href = channelPreviewHref(text);
  const [settled, setSettled] = useState<string>();
  useEffect(() => {
    if (!href) return;
    const timer = window.setTimeout(() => setSettled(href), 450);
    return () => window.clearTimeout(timer);
  }, [href]);
  if (!href || href !== settled) return null;
  if (mode === 'off') return <button type="button" onClick={onOpen} className="flex min-h-8 items-center gap-2 px-3 text-xs text-[var(--text-secondary)]"><Link2 size={16}/> Restore link preview</button>;
  return <div className="flex min-w-0 items-center gap-1 px-2 pt-2">
    <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-2 rounded-xl px-1 py-1" aria-label="Customize link preview">
      <Link2 size={24} className="shrink-0 text-[var(--vanta-gold-bright)]"/>
      <LinkPreviewContent href={href} children={new URL(href).hostname} compact/>
    </button>
    <button type="button" onClick={onRemove} aria-label="Remove link preview" className="grid h-9 w-9 shrink-0 place-items-center text-[var(--text-secondary)]"><X size={19}/></button>
  </div>;
}

export default function ChannelLinkPreviewEditor({text, mode, onApply, onClose, media = []}: {text: string; mode: ChannelPreviewMode; onApply: (value: ChannelPreviewMode)=>void; onClose: ()=>void; media?: {url: string; type: string}[]}) {
  const [choice,setChoice] = useState<ChannelPreviewMode>(mode === 'off' ? 'below-large' : mode);
  const above = choice.startsWith('above');
  const small = choice.endsWith('small');
  const row = 'flex min-h-12 w-full items-center gap-4 px-4 text-left text-sm hover:bg-[var(--surface-secondary)]';
  return <section role="dialog" aria-modal="true" aria-label="Link Preview" className="vanta-channel-reference-overlay fixed inset-0 z-[110] flex h-[var(--chat-viewport-height,100dvh)] flex-col overflow-y-auto bg-[var(--background)] px-2 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-[var(--text-primary)]" onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();onClose();}}}>
    <header className="mt-2 flex items-center gap-3 rounded-xl bg-[var(--surface)] px-3 py-3">
      <button type="button" onClick={onClose} aria-label="Back" className="grid h-9 w-9 place-items-center"><ArrowLeft size={21}/></button>
      <div><h2 className="font-semibold">Link Preview</h2><p className="text-xs text-[var(--text-secondary)]">Change how your link looks</p></div>
    </header>
    <div className="mx-auto mt-8 w-full max-w-[400px] px-2">
      <div className="ml-auto w-[88%] overflow-hidden rounded-2xl bg-[var(--surface-secondary)] p-3">
        {media.length>0 && <div className="mb-2 grid grid-cols-2 gap-1">{media.map((item,i)=>item.type==='VIDEO'?<video key={i} src={item.url} muted playsInline preload="metadata" className="max-h-28 w-full object-contain"/>:<img key={i} src={item.url} alt="" className="max-h-28 w-full object-contain"/>)}</div>}
        {above && <ChannelLinkCard text={text} mode={choice}/>}
        <div className="whitespace-pre-wrap break-words text-sm leading-relaxed"><ChannelCaption text={text}/></div>
        {!above && <ChannelLinkCard text={text} mode={choice}/>}
      </div>
      <div className="ml-auto mt-2 w-[min(100%,248px)] overflow-hidden rounded-xl bg-[var(--surface)] text-[var(--text-primary)]" aria-label="Link preview options">
        <button type="button" className={row} onClick={()=>setChoice(above?(small?'below-small':'below-large'):(small?'above-small':'above-large'))}>{above?<ArrowDownToLine size={20}/>:<ArrowUpToLine size={20}/>} {above?'Move Down':'Move Up'}</button>
        <button type="button" className={row} onClick={()=>setChoice(above?(small?'above-large':'above-small'):(small?'below-large':'below-small'))}>{small?<Maximize2 size={20}/>:<Minimize2 size={20}/>} {small?'Enlarge Photo':'Shrink Photo'}</button>
        <div className="border-t border-[var(--surface-secondary)]"/>
        <button type="button" className={row} onClick={()=>onApply(choice)}><CheckCircle2 size={20}/> Apply Changes</button>
        <button type="button" className={row+' text-red-400'} onClick={()=>onApply('off')}><Trash2 size={20}/> Do Not Preview</button>
      </div>
    </div>
  </section>;
}
