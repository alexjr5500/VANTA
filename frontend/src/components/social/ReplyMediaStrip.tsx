'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Film, Image as ImageIcon, Loader2 } from 'lucide-react';
import { nativeGalleryConnection, parseNativeGallery, type NativeRecentMedia, type NativeGalleryStatus } from '@/lib/nativeStatusGallery';

type Props = {
  files: File[];
  disabled: boolean;
  browse: () => void;
  add: (files: File[]) => void;
  remove: (file: File) => void;
  onBusy: (busy: boolean) => void;
};

// Weak keys keep selection numbers through a collapse without retaining a gallery.
const source = new WeakMap<File, string>();
const tile = 'relative grid h-[72px] w-[72px] shrink-0 place-items-center overflow-hidden rounded-xl bg-[var(--surface)]';
const keyFor = (item: NativeRecentMedia) => item.mediaUrl;

function duration(ms: number) {
  const seconds = Math.max(1, Math.round(ms / 1000));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

export default function ReplyMediaStrip({ files, disabled, browse, add, remove, onBusy }: Props) {
  const [status, setStatus] = useState<NativeGalleryStatus>('loading');
  const [items, setItems] = useState<NativeRecentMedia[]>([]);
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const full = files.length >= 4;

  const refresh = useCallback(() => {
    try {
      const connection = nativeGalleryConnection();
      const current = connection
        ? parseNativeGallery(connection.bridge.listRecent(connection.nonce), location.origin, connection.nonce)
        : { status: 'unavailable' as const, items: [] };
      setStatus(current.status);
      setItems(current.items.slice(0, 24));
      if (current.status !== 'ready') request.current?.abort();
    } catch {
      request.current?.abort();
      setItems([]);
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    refresh();
    const events = ['vanta-native-gallery-ready', 'vanta-native-gallery-changed', 'focus'];
    events.forEach(name => window.addEventListener(name, refresh));
    return () => {
      events.forEach(name => window.removeEventListener(name, refresh));
      request.current?.abort();
      request.current = null;
      onBusy(false);
    };
  }, [refresh, onBusy]);

  const access = () => {
    try {
      const connection = nativeGalleryConnection();
      if (!connection) return browse();
      connection.bridge.requestAccess(connection.nonce);
    } catch { setError('Unable to request access. Use the photo picker.'); }
  };

  const toggle = async (item: NativeRecentMedia, index: number) => {
    if (request.current || disabled) return;
    setError('');
    if (index >= 0) { remove(files[index]); return; }
    if (full) return;
    const controller = new AbortController();
    request.current = controller;
    onBusy(true);
    setLoading(item.id);
    try {
      const connection = nativeGalleryConnection();
      if (!connection) throw new Error();
      const current = parseNativeGallery(connection.bridge.listRecent(connection.nonce), location.origin, connection.nonce);
      const chosen = current.items.find(candidate => keyFor(candidate) === keyFor(item));
      if (!chosen || chosen.name !== item.name || chosen.size !== item.size || chosen.mimeType !== item.mimeType) {
        refresh();
        throw new Error();
      }
      const limit = (chosen.mimeType.startsWith('video/') ? 100 : 15) * 1024 * 1024;
      if (chosen.size > limit) { setError('This attachment is too large. Choose a smaller file.'); return; }
      const response = await fetch(chosen.mediaUrl, { cache: 'no-store', redirect: 'error', signal: controller.signal });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      if (!blob.size || blob.size > limit || (blob.type && blob.type !== chosen.mimeType)) throw new Error();
      const file = new File([blob], chosen.name, { type: chosen.mimeType });
      source.set(file, keyFor(chosen));
      add([file]);
    } catch {
      if (!controller.signal.aborted) setError('Could not read this item. Try the photo picker.');
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading('');
        onBusy(false);
      }
    }
  };

  return <div className="min-w-0 basis-full">
    {error && <p role="status" className="pb-1 text-xs text-white/75">{error}</p>}
    <div role="group" aria-label="Recent media" className="flex gap-2 overflow-x-auto overscroll-x-contain py-1 scrollbar-hide">
      <button type="button" className={tile + ' border border-white/15 disabled:opacity-40'}
        disabled={disabled || !!loading || full} aria-label="Take a photo" onClick={() => camera.current?.click()}>
        <Camera size={24}/>
      </button>
      <input hidden type="file" ref={camera} accept="image/*" capture="environment"
        onChange={event => { const photo = event.target.files?.[0]; if (photo) add([photo]); event.target.value = ''; }}/>
      {status === 'permission' && <button type="button" className="shrink-0 rounded-xl bg-[var(--surface)] px-4 text-sm" onClick={access}>Allow recent photos</button>}
      {items.map(item => {
        const index = files.findIndex(file => source.get(file) === keyFor(item));
        return <button type="button" className={tile} key={item.id} aria-label={item.name} aria-pressed={index >= 0}
          disabled={disabled || !!loading || (full && index < 0)} onClick={() => void toggle(item, index)}>
          <img src={item.thumbnailUrl} alt="" loading="lazy" className="h-full w-full object-cover"/>
          {item.mimeType.startsWith('video/') && <span className="absolute bottom-1 left-1 rounded bg-black/75 px-1 py-0.5 text-[11px] tabular-nums text-white">
            {item.durationMs ? duration(item.durationMs) : <Film size={14}/>}
          </span>}
          {loading === item.id && <Loader2 className="absolute animate-spin" size={20}/>}
          {index >= 0 && <span className="absolute inset-0 rounded-xl border-2 border-theme-accent-base bg-black/20">
            <span className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-theme-accent-base text-xs font-bold text-[#171b20]">{index + 1}</span>
          </span>}
        </button>;
      })}
      <button type="button" className={tile + ' content-center gap-1 text-xs disabled:opacity-40'} disabled={disabled || !!loading || full} onClick={browse}>
        <ImageIcon size={20}/>Browse
      </button>
    </div>
  </div>;
}
