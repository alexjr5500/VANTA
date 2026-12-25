'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { fetchExpressionCatalog, type RemoteExpression } from '@/lib/klipyExpressions';

type Props = {
  token: string; kind: 'gif' | 'sticker'; query: string; disabled?: boolean;
  fallback: ReactNode; onSelect: (item: RemoteExpression) => void;
};
const moods = ['Trending', 'Funny', 'African reactions', 'Love', 'Animals', 'Lifestyle', 'Celebration'];
export default function KlipyCatalog({ token, kind, query, disabled, fallback, onSelect }: Props) {
  const [category, setCategory] = useState('Trending');
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const term = query.trim() || (kind === 'sticker' && category !== 'Trending' ? category : '');
  const requestKey = JSON.stringify([kind, term, page, attempt]);
  const [result, setResult] = useState<{ key: string; items: RemoteExpression[]; hasMore: boolean; state: 'ready' | 'disabled' | 'error' }>();
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const timeout = setTimeout(() => controller.abort(), 15000);
      void fetchExpressionCatalog(token, kind, term, page, controller.signal).then(data => {
        if (!controller.signal.aborted) setResult({ key: requestKey, items: data?.items || [], hasMore: data?.hasMore === true, state: data ? 'ready' : 'disabled' });
      }).catch(() => {
        if (!disposed) setResult({ key: requestKey, items: [], hasMore: false, state: 'error' });
      }).finally(() => clearTimeout(timeout));
    }, 450);
    let disposed = false;
    return () => { disposed = true; clearTimeout(timer); controller.abort(); };
  }, [token, kind, term, page, requestKey]);
  const current = result?.key === requestKey ? result : undefined;
  if (current?.state === 'disabled') return <>{fallback}</>;
  return <>
    {kind === 'sticker' && !query.trim() && <div className="vanta-expression-moods flex gap-1 overflow-x-auto px-2 scrollbar-hide" role="group" aria-label="Sticker categories">{moods.map(mood => <button key={mood} type="button" aria-pressed={category === mood} onClick={() => { setCategory(mood); setPage(1); }} className="vanta-chat-expression-tab shrink-0 rounded-full px-3 text-xs">{mood}</button>)}</div>}
    {!current ? <p role="status" className="py-5 text-center text-sm opacity-70">Loading {kind === 'gif' ? 'GIFs' : 'stickers'}…</p> : current.state === 'error' ? <>
      <p role="status" className="p-2 text-center text-sm">Library temporarily unavailable. <button type="button" className="underline" onClick={() => setAttempt(n => n + 1)}>Retry</button></p>{fallback}
    </> : <>
      <div className={kind === 'gif' ? 'vanta-expression-gif-grid' : 'vanta-expression-sticker-grid'}>{current.items.map(item => <button type="button" key={item.kind+item.id} disabled={disabled} aria-label={'Send ' + item.name} title={item.name} onClick={() => onSelect(item)} className="vanta-chat-expression-option vanta-expression-media disabled:opacity-50">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={item.preview} referrerPolicy="no-referrer" alt="" loading="lazy" width={120} height={120} />
        {item.attribution && <span className="block truncate text-[10px]">{item.attribution}</span>}
      </button>)}</div>
      {!current.items.length && <p role="status" className="py-5 text-center text-sm opacity-70">No matching results</p>}
      <div className="flex items-center justify-between px-3 py-2 text-xs">
        <button type="button" className="vanta-chat-expression-tab" disabled={page === 1} onClick={() => setPage(n => Math.max(1,n-1))}>Previous</button>
        <span>Powered by KLIPY</span>
        <button type="button" className="vanta-chat-expression-tab" disabled={!current.hasMore} onClick={() => setPage(n => n+1)}>Next</button>
      </div>
    </>}
  </>;
}
