'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Check, ChevronDown, ChevronUp, Film, Folder, Image as ImageIcon, X } from 'lucide-react';
import { nativeGalleryConnection, parseNativeGallery, type NativeRecentMedia, type NativeGalleryStatus } from '@/lib/nativeStatusGallery';

import VantaPopup from '@/components/ui/VantaPopup';

interface Props {
  remaining: number;
  onClose: () => void;
  onBrowse: () => void;
  onCamera: () => void;
  onAdd: (files: File[]) => void;
}

const LIMIT_IMAGE = 15 * 1024 * 1024;
const LIMIT_VIDEO = 100 * 1024 * 1024;
const limitFor = (item: NativeRecentMedia) => item.mimeType.startsWith('video/') ? LIMIT_VIDEO : LIMIT_IMAGE;

/** Gallery access is opt-in, local to the trusted native WebView. Only files
 * explicitly confirmed by the user enter the existing upload pipeline. */
export default function PostGallery({ remaining, onClose, onBrowse, onCamera, onAdd }: Props) {
  const [status, setStatus] = useState<NativeGalleryStatus>('loading');
  const [items, setItems] = useState<NativeRecentMedia[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [album, setAlbum] = useState('');
  const [albumPickerOpen, setAlbumPickerOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);

  const refresh = useCallback(() => {
    try {
      const connection = nativeGalleryConnection();
      const result = connection
        ? parseNativeGallery(connection.bridge.listRecent(connection.nonce), window.location.origin, connection.nonce)
        : { status: 'unavailable' as const, items: [] };
      setStatus(result.status);
      setItems(result.items);
      setSelected(previous => previous.filter(id => result.items.some(item => item.id === id)));
      setAlbum(previous => result.items.some(item => item.albumId === previous) ? previous : '');
    } catch {
      setStatus('error');
      setItems([]);
      setSelected([]);
    }
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener('vanta-native-gallery-ready', refresh);
    window.addEventListener('vanta-native-gallery-changed', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      request.current?.abort();
      window.removeEventListener('vanta-native-gallery-ready', refresh);
      window.removeEventListener('vanta-native-gallery-changed', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [refresh]);

  const grant = () => {
    const connection = nativeGalleryConnection();
    if (!connection) { onBrowse(); return; }
    try { connection.bridge.requestAccess(connection.nonce); }
    catch { setError('Could not open photo access. Use Browse instead.'); }
  };

  const toggle = (item: NativeRecentMedia) => {
    if (request.current) return;
    setError('');
    if (selected.includes(item.id)) {
      setSelected(previous => previous.filter(id => id !== item.id));
      return;
    }
    if (item.size > limitFor(item)) {
      setError(item.mimeType.startsWith('video/') ? 'Video exceeds 100 MB.' : 'Photo exceeds 15 MB.');
      return;
    }
    setSelected(previous => previous.length < remaining ? [...previous, item.id] : previous);
  };

  const confirm = async () => {
    if (request.current || !selected.length || selected.length > remaining) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const connection = nativeGalleryConnection();
      if (!connection) throw new Error('Gallery disconnected. Please reopen it.');
      const current = parseNativeGallery(connection.bridge.listRecent(connection.nonce), window.location.origin, connection.nonce);
      if (current.status !== 'ready') throw new Error('Photo access changed. Please select again.');
      const files: File[] = [];
      // Fetch only explicit selections, sequentially, in their numbered order.
      for (const id of selected) {
        const item = current.items.find(entry => entry.id === id);
        if (!item || item.size > limitFor(item)) throw new Error('A selected item is no longer available or is too large.');
        const response = await fetch(item.mediaUrl, { cache: 'no-store', signal: controller.signal, redirect: 'error' });
        if (!response.ok) throw new Error('Could not read a selected item.');
        const blob = await response.blob();
        if (!blob.size || blob.size > limitFor(item)) throw new Error('Selected media is empty or exceeds the upload limit.');
        files.push(new File([blob], item.name, { type: item.mimeType }));
      }
      if (!controller.signal.aborted) onAdd(files);
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Unable to read selected media.');
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const albums = Array.from(new Map(items.flatMap(item => item.albumId && item.albumName ? [[item.albumId, item.albumName] as const] : [])).entries());
  const visible = album ? items.filter(item => item.albumId === album) : items;
  return (
    <section aria-label="Post media gallery" className="flex min-h-0 max-h-[75%] shrink flex-col overflow-y-auto overscroll-contain border-t border-[var(--border)] bg-[var(--background)]">
      <div className="flex shrink-0 items-center justify-center">
        <button type="button" onClick={() => setExpanded(value => !value)} aria-expanded={expanded}
          aria-label={expanded ? 'Collapse gallery' : 'Expand gallery'} className="grid h-8 w-full place-items-center text-[var(--text-primary)]">
          {expanded ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
        </button>
      </div>
      <div className="flex shrink-0 items-center gap-2 px-3 pb-2">
        <button aria-label="Media album" aria-haspopup="dialog" type="button" onClick={() => setAlbumPickerOpen(true)} disabled={busy}
          className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-sm font-semibold text-[var(--text-primary)] disabled:opacity-50">
          <span className="truncate">{albums.find(([id]) => id === album)?.[1] || 'Recents'}</span><ChevronDown size={17} className="shrink-0 text-[var(--text-secondary)]"/>
        </button>
        {albumPickerOpen && <VantaPopup title="Media folders" originMenu onClose={() => setAlbumPickerOpen(false)}>
          <div className="space-y-1">
            {[['', 'Recents'], ...albums].map(([id, name]) => <button key={id} type="button" aria-pressed={album === id} onClick={() => { setAlbum(id); setAlbumPickerOpen(false); }}
              className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm ${album === id ? 'bg-[var(--active-soft)] text-[var(--active)]' : 'hover:bg-[var(--surface-hover)]'}`}>
              {id ? <Folder size={19} className="shrink-0"/> : <ImageIcon size={19} className="shrink-0"/>}
              <span className="min-w-0 flex-1 break-words">{name}</span>{album === id && <Check size={18} className="shrink-0"/>}
            </button>)}
          </div>
        </VantaPopup>}
        <button type="button" disabled={busy || selected.length > 0} onClick={onBrowse} className="min-h-11 px-2 text-sm font-semibold text-theme-accent-base disabled:opacity-40">Browse</button>
        <button type="button" onClick={onClose} aria-label="Close gallery" className="grid h-11 w-11 shrink-0 place-items-center text-[var(--text-primary)]"><X size={22} /></button>
      </div>
      <div className={expanded ? 'h-[min(55dvh,420px)] min-h-[64px] shrink overflow-y-auto overscroll-contain' : 'h-[min(26dvh,220px)] min-h-[64px] shrink overflow-y-auto overscroll-contain'}>
        <div className="grid grid-cols-3 gap-[2px]">
          <button type="button" onClick={onCamera} disabled={busy || remaining === 0 || selected.length > 0}
            className="flex aspect-square flex-col items-center justify-center gap-2 bg-[var(--surface)] text-theme-accent-base disabled:opacity-40" aria-label="Open camera">
            <Camera size={30} /><span className="text-xs">Camera</span>
          </button>
          {visible.map(item => {
            const index = selected.indexOf(item.id);
            return <button key={item.id} type="button" aria-pressed={index >= 0} aria-label={`${index >= 0 ? 'Deselect' : 'Select'} ${item.name}`}
              disabled={busy || (index < 0 && selected.length >= remaining)} onClick={() => toggle(item)}
              className="relative aspect-square overflow-hidden bg-[var(--surface)] disabled:opacity-50">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={item.thumbnailUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
              {item.mimeType.startsWith('video/') && <Film size={18} className="absolute bottom-2 left-2 text-white drop-shadow-md" />}
              <span className={`absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full border-2 text-xs font-bold ${index >= 0 ? 'border-theme-accent-base bg-theme-accent-base text-black' : 'border-white bg-black/30 text-white'}`}>{index >= 0 ? index + 1 : ''}</span>
            </button>;
          })}
          {(status !== 'ready' || visible.length === 0) && <button type="button" onClick={onBrowse} disabled={busy || !remaining || selected.length > 0} className="flex aspect-square flex-col items-center justify-center gap-2 bg-[var(--surface)] text-[var(--text-primary)] disabled:opacity-40"><ImageIcon size={28} /><span className="text-xs">Photos &amp; videos</span></button>}
        </div>
        {status === 'permission' && <button type="button" onClick={grant} className="mx-auto my-3 block rounded-full bg-theme-accent-base px-4 py-2 text-sm font-semibold text-black">Allow photo access</button>}
        {status === 'loading' && <p role="status" className="p-3 text-center text-xs">Loading recent media…</p>}
        {status === 'unavailable' && <p className="p-3 text-center text-xs text-[var(--text-primary)]">Use Browse to select media from your device.</p>}
        {status === 'error' && <p role="status" className="p-3 text-center text-xs">Gallery unavailable. Use Browse to select files.</p>}
      </div>
      {error && <p role="alert" className="px-3 py-2 text-sm text-red-500">{error}</p>}
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-2 pb-[max(8px,var(--vanta-creation-safe-bottom,var(--vanta-visible-safe-bottom,env(safe-area-inset-bottom,0px))))]">
        <span aria-live="polite" className="text-xs text-[var(--text-primary)]">{selected.length} / {remaining} selected</span>
        <button type="button" disabled={busy || !selected.length || selected.length > remaining} onClick={confirm} className="min-h-11 rounded-full bg-theme-accent-base px-5 text-sm font-bold text-black disabled:opacity-40">{busy ? 'Adding…' : `Add (${selected.length})`}</button>
      </div>
    </section>
  );
}
