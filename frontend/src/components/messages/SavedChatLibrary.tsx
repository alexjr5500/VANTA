'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Bookmark, Trash2, X } from 'lucide-react';
import { listPostCollection, removePostCollection, type SavedKind, type SavedPage } from '@/lib/messageShare';

export default function SavedChatLibrary({ token, onClose, onOpenChat }: { token: string; onClose: () => void; onOpenChat: (id: string) => void }) {
  const [kind, setKind] = useState<SavedKind>('SAVED');
  const [page, setPage] = useState<SavedPage>({ items: [], nextCursor: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const version = useRef(0);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => { panel.current?.focus(); }, []);
  const load = async (cursor?: string, signal?: AbortSignal) => {
    const current = ++version.current;
    setBusy(true); setError('');
    try {
      const result = await listPostCollection(token, kind, cursor, signal);
      if (version.current === current && !signal?.aborted) setPage(old => cursor ? { items: [...old.items, ...result.items.filter(item => !old.items.some(previous => previous.messageId === item.messageId))], nextCursor: result.nextCursor } : result);
    } catch (err) {
      if (version.current === current && !signal?.aborted) setError(err instanceof Error ? err.message : 'Could not load collection');
    } finally { if (version.current === current && !signal?.aborted) setBusy(false); }
  };
  useEffect(() => {
    const controller = new AbortController();
    setPage({ items: [], nextCursor: null }); void load(undefined, controller.signal);
    return () => { controller.abort(); version.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, kind]);
  const remove = async (id: string) => {
    if (busy) return;
    const current = ++version.current;
    setBusy(true); setError('');
    try { await removePostCollection(token, id, kind); if (version.current === current) setPage(old => ({ ...old, items: old.items.filter(item => item.messageId !== id) })); }
    catch (err) { if (version.current === current) setError(err instanceof Error ? err.message : 'Could not remove post'); }
    finally { if (version.current === current) setBusy(false); }
  };
  return <div className="vanta-sharing-layer absolute inset-0 z-[100] flex items-end justify-center md:items-center">
    <section role="dialog" aria-modal="true" aria-label="Saved Messages and Bookmarks" tabIndex={-1} ref={panel} className="vanta-sharing-panel flex min-h-0 w-full max-w-xl flex-col overflow-hidden rounded-t-3xl border md:rounded-3xl" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
      <header className="flex min-h-14 shrink-0 items-center gap-3 border-b px-4"><Bookmark size={22} className="vanta-share-accent"/><h2 className="flex-1 font-semibold">My saved posts</h2><button type="button" aria-label="Close saved posts" className="vanta-share-icon" onClick={onClose}><X size={21}/></button></header>
      <div role="tablist" aria-label="Saved collection" className="grid grid-cols-2 gap-2 p-3">{([['SAVED','Saved Messages'],['BOOKMARK','Bookmarks']] as const).map(([value,label]) => <button type="button" key={value} role="tab" aria-selected={kind===value} onClick={() => setKind(value)} className="vanta-share-tab min-h-11 rounded-lg text-sm font-semibold">{label}</button>)}</div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {error && <p role="alert" className="vanta-share-error rounded-xl p-3 text-sm">{error}</p>}
        {busy && !page.items.length && <p role="status" className="vanta-share-muted text-center text-sm">Loading…</p>}
        {!busy && !error && !page.items.length && <p className="vanta-share-muted p-4 text-center text-sm">No accessible posts in this collection{page.nextCursor ? ' on this page' : ''}.</p>}
        {page.items.map(item => <article key={item.messageId} className="vanta-share-input mb-2 rounded-xl border p-3">
          <div className="flex items-center gap-2"><strong className="vanta-share-accent min-w-0 flex-1 truncate text-xs">{item.source}</strong><button type="button" disabled={busy} aria-label="Remove saved post" className="vanta-share-icon" onClick={() => void remove(item.messageId)}><Trash2 size={17}/></button></div>
          <p className="whitespace-pre-wrap break-words text-sm">{item.content || 'Media post'}</p>
          {item.attachmentCount>0 && <p className="vanta-share-muted mt-1 text-xs">{item.attachmentCount} attachment{item.attachmentCount===1?'':'s'}</p>}
          <button type="button" className="vanta-share-accent mt-2 min-h-10 text-sm font-semibold" onClick={() => onOpenChat(item.conversationId)}>Open original chat</button>
        </article>)}
        {page.nextCursor && <button type="button" disabled={busy} onClick={() => void load(page.nextCursor!)} className="vanta-share-accent min-h-11 w-full text-sm">Load more</button>}
      </div>
      <p className="vanta-share-muted border-t px-4 py-3 text-xs">Saved privately to your account. Posts remain available only while you can access their original conversation.</p>
    </section>
  </div>;
}
