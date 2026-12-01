'use client';

import { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, Play, Film, AlertCircle } from 'lucide-react';
import { useChatDataSaver } from '@/lib/chatDataSaver';
import { mediaTime } from '@/lib/chatMediaPreview';

type Props = { url?: string; fileType: string; fileName?: string; contain?: boolean; transparent?: boolean };

/** Reserve the tile before decoding; no full-screen media or offscreen video
 * downloads until needed. The stored attachment URL is never rewritten. */
export default function ChatMediaTile({ url, fileType, fileName, contain = false, transparent = false }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [duration, setDuration] = useState(0);
  const saver = useChatDataSaver();
  const video = fileType === 'VIDEO';
  useEffect(() => {
    const node = ref.current;
    if (!node || (saver && !url?.startsWith('blob:'))) return;
    if (typeof IntersectionObserver === 'undefined') { setNear(true); return; }
    const observer = new IntersectionObserver(entries => {
      const visible = entries.some(entry => entry.isIntersecting);
      // Keep already-requested images mounted to avoid flicker and re-decoding.
      // Videos still release their element outside the viewport.
      if (visible || video) setNear(visible);
      if (!visible && video) setReady(false);
    }, { rootMargin: '100px', threshold: 0 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [saver, url, video]);
  useEffect(() => { setReady(false); setFailed(false); setDuration(0); }, [url]);
  useEffect(() => { if (!near || (saver && !url?.startsWith('blob:'))) setReady(false); }, [near, saver, url]);
  const local = Boolean(url?.startsWith('blob:'));
  const load = near && (!saver || local) && Boolean(url) && !failed;
  return <div ref={ref} className={`relative h-full w-full overflow-hidden ${transparent ? "bg-transparent" : "bg-[var(--surface-secondary)]"}`}>
    {load && (video
      ? <video key={url} src={url} muted playsInline preload="metadata" aria-hidden="true" className={`h-full w-full ${contain ? 'object-contain' : 'object-cover'}`} onLoadedMetadata={event => { const media = event.currentTarget; if (Number.isFinite(media.duration)) { setDuration(media.duration); if (media.duration > .15 && media.readyState < 2) media.currentTime = .1; } }} onLoadedData={() => setReady(true)} onSeeked={() => setReady(true)} onError={() => setFailed(true)}/>
      : <img key={url} src={url} alt={fileName || 'Image attachment'} loading="eager" decoding="async" referrerPolicy="no-referrer" className={`h-full w-full ${contain ? 'object-contain' : 'object-cover'}`} onLoad={() => setReady(true)} onError={() => setFailed(true)}/>)}
    {(!load || !ready) && <span className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 text-white/60">{failed ? <AlertCircle size={23}/> : video ? <Film size={24}/> : <ImageIcon size={24}/>}<span className="max-w-full px-2 text-center text-[11px]">{failed ? 'Preview unavailable' : saver ? 'Tap to view' : video ? 'Video' : 'Image'}</span></span>}
    {video && <span className="pointer-events-none absolute inset-0 grid place-items-center"><span className="grid h-10 w-10 place-items-center rounded-full bg-black/65 text-white ring-1 ring-white/25"><Play size={18} className="ml-0.5 fill-current"/></span></span>}
    {video && duration > 0 && <span className="absolute bottom-1.5 right-1.5 rounded-md bg-black/75 px-2 py-1 text-xs tabular-nums text-white">{mediaTime(duration)}</span>}
  </div>;
}
