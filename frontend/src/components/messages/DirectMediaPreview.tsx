'use client';

import { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, Play, Video, Loader2 } from 'lucide-react';
import { useChatDataSaver } from '@/lib/chatDataSaver';

export type DirectMediaItem = { url?: string; fileType: string; fileName?: string };
export default function DirectMediaPreview({ attachment, single = false, onOpen }: { attachment: DirectMediaItem; single?: boolean; onOpen: () => void }) {
  const root = useRef<HTMLButtonElement>(null);
  const [near, setNear] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [duration, setDuration] = useState(0);
  const dataSaver = useChatDataSaver();
  const isVideo = attachment.fileType === 'VIDEO';
  const local = Boolean(attachment.url?.startsWith('blob:'));
  const enabled = !!attachment.url && near && (!dataSaver || local);
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') { setNear(true); return; }
    const observer = new IntersectionObserver(entries => setNear(Boolean(entries[0]?.isIntersecting)), { rootMargin: '160px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { setReady(false); setFailed(false); setDuration(0); }, [attachment.url, enabled]);
  return <button ref={root} type="button" disabled={!attachment.url} onClick={onOpen} aria-label={`Open ${attachment.fileName || (isVideo ? 'video' : 'image')}`} className="vanta-direct-media-tile relative block h-full w-full overflow-hidden text-left">
    {enabled && !failed && (isVideo ? (
      <video key={attachment.url} src={attachment.url} muted playsInline preload="metadata" aria-hidden="true" className={`h-full w-full ${single ? 'object-contain' : 'object-cover'}`} onLoadedMetadata={event => {
        const video = event.currentTarget;
        if (Number.isFinite(video.duration)) { setDuration(video.duration); if (video.duration > .15 && video.readyState < 2) video.currentTime = .1; }
      }} onLoadedData={() => setReady(true)} onSeeked={() => setReady(true)} onError={() => setFailed(true)} />
    ) : (
      <img key={attachment.url} src={attachment.url} alt={attachment.fileName || 'Shared image'} loading="lazy" decoding="async" referrerPolicy="no-referrer" className={`h-full w-full ${single ? 'object-contain' : 'object-cover'}`} onLoad={() => setReady(true)} onError={() => setFailed(true)} />
    ))}
    {(!enabled || failed || !ready) && <span className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#171722] px-2 text-center text-xs text-white/70">
      {failed || !enabled || isVideo ? (isVideo ? <Video size={24}/> : <ImageIcon size={24}/>) : <Loader2 size={22} className="motion-safe:animate-spin"/>}
      <span>{failed ? 'Open to retry' : !enabled ? (dataSaver && !local ? 'Tap to view' : 'Media preview') : isVideo ? 'Video' : 'Loading image…'}</span>
    </span>}
    {isVideo && <span className="pointer-events-none absolute inset-0 grid place-items-center"><span className="grid h-11 w-11 place-items-center rounded-full bg-black/70 text-white ring-1 ring-white/25"><Play size={19} className="ml-0.5 fill-current"/></span></span>}
    {isVideo && duration > 0 && <span className="absolute bottom-1.5 right-1.5 rounded-md bg-black/75 px-2 py-1 text-[10px] tabular-nums text-white">{Math.floor(duration / 60)}:{String(Math.floor(duration % 60)).padStart(2,'0')}</span>}
  </button>;
}
