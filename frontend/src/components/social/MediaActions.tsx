'use client';
import { useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { apiPost } from '@/lib/apiClient';
import { changeLibrary, library } from '@/lib/mediaLibrary';
import { useToast } from '@/components/ui/Toast';
import { FolderPlus, Clock, EyeOff, CircleMinus, PlusCircle, Maximize } from 'lucide-react';

export type MediaTarget = {
  path: string; creator: string; video?: HTMLVideoElement | null;
  clear?: () => void; dismiss?: (creator: boolean) => void;
};
export default function MediaActions({ target, close, button }: { target: MediaTarget; close: () => void; button: string }) {
  const { user, token } = useAuth();
  const toast = useToast();
  const [mode, setMode] = useState<'list'|'story'|'collection'>('list');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const { path, video, creator } = target;
  const id = user?.id || '';
  const publish = async () => {
    if (busy || !token) return;
    setBusy(true);
    try {
      await apiPost('/api/stories/text', { text: 'VANTA ' + path }, token, undefined, { noRetry: true });
      toast.success('Shared to your story');
      close();
    } catch { toast.error('Could not share to story'); } finally { setBusy(false); }
  };
  const hide = (all: boolean) => {
    changeLibrary(id, data => {
      if (all) data.hidden = [...new Set([creator, ...data.hidden])];
      else data.dismissed = [...new Set([path, ...data.dismissed])].slice(0,500);
    });
    target.dismiss?.(all);
    toast.success(all ? 'Creator hidden on this device' : 'Recommendation hidden');
    close();
  };
  if (mode === 'story') return <div className="p-3 text-sm">
    Share a link to this {path.startsWith('/reels/') ? 'reel' : 'post'} with your story audience?
    <button disabled={busy} className={button + ' text-theme-accent-base'} onClick={publish}>Publish story</button>
    <button className={button} onClick={() => setMode('list')}>Back</button>
  </div>;
  if (mode === 'collection') return <form className="p-3" onSubmit={e => {
    e.preventDefault();
    const key = name.trim();
    if (!key || key in Object.prototype) return;
    changeLibrary(id, data => { data.collections[key] = [...new Set([path, ...(data.collections[key] || [])])]; });
    toast.success('Saved to ' + key);
    close();
  }}>
    <input autoFocus aria-label="Collection name" className="w-full rounded-lg bg-white/10 p-3" placeholder="Collection name" value={name} maxLength={48} onChange={e => setName(e.target.value)} />
    {Object.keys(library(id).collections).map(key => <button type="button" className={button} key={key} onClick={() => setName(key)}>{key}</button>)}
    <button className={button + ' text-theme-accent-base'} disabled={!name.trim()}>Save on this device</button>
  </form>;
  return <>
    {video && <div className={button}><span>Speed</span>{[.5,1,1.5,2].map(rate =>
      <button type="button" key={rate} aria-pressed={rate === video.playbackRate} className="min-h-11 flex-1 aria-pressed:text-theme-accent-base" onClick={() => { video.playbackRate = rate; close(); }}>{rate}×</button>)}</div>}
    {target.clear && <button className={button} onClick={() => { target.clear?.(); close(); }}><Maximize size={18}/>Clear screen</button>}
    {video && <button className={button} onClick={async () => {
      try { await navigator.clipboard.writeText(location.origin + path + '?t=' + Math.floor(video.currentTime)); toast.success('Timestamp link copied'); close(); }
      catch { toast.error('Could not copy timestamp'); }
    }}><Clock size={18}/>Copy link at current time</button>}
    {id && <>
      <button className={button} onClick={() => setMode('story')}><PlusCircle size={18}/>Share to story</button>
      <button className={button} onClick={() => setMode('collection')}><FolderPlus size={18}/>Save to collection</button>
      {creator && creator !== id && target.dismiss && <>
        <button className={button} onClick={() => hide(false)}><CircleMinus size={18}/>Not interested</button>
        <button className={button} onClick={() => hide(true)}><EyeOff size={18}/>Hide this creator</button>
      </>}
    </>}
  </>;
}
