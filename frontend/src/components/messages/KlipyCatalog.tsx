'use client';

import { useEffect, useState } from 'react';
import { fetchExpressionCatalog, type RemoteExpression } from '@/lib/klipyExpressions';

type Props = {
  token: string; kind: 'gif' | 'sticker'; query: string; disabled?: boolean;
  onUseLocal: () => void; onSelect: (item: RemoteExpression) => void;
};
const moods = ['Trending', 'Funny', 'African reactions', 'Love', 'Animals', 'Lifestyle', 'Celebration'];
export default function KlipyCatalog({ token, kind, query, disabled, onUseLocal, onSelect }: Props) {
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
  if (current?.state === 'disabled' || current?.state === 'error') return (
    <KlipyUnavailable state={current.state} onRetry={() => setAttempt(n => n + 1)} onUseLocal={onUseLocal}/>
  );
  return <>
    {kind === 'sticker' && !query.trim() && <div className="vanta-expression-moods flex gap-1 overflow-x-auto px-2 scrollbar-hide" role="group" aria-label="Sticker categories">{moods.map(mood => <button key={mood} type="button" aria-pressed={category === mood} onClick={() => { setCategory(mood); setPage(1); }} className="vanta-chat-expression-tab shrink-0 rounded-full px-3 text-xs">{mood}</button>)}</div>}
    {!current ? <p role="status" className="py-5 text-center text-sm opacity-70">Loading {kind === 'gif' ? 'GIFs' : 'stickers'}…</p> : <>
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

/** Disabled configuration is not an outage: retry is reserved for errors. */
export function KlipyUnavailable({ state, onRetry, onUseLocal }: {
  state: 'disabled' | 'error'; onRetry: () => void; onUseLocal: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-5 text-center">
      <p role="status" className="text-sm text-[var(--text-secondary)]">
        {state === 'disabled' ? 'KLIPY is not enabled yet.' : 'KLIPY could not load. Try again.'}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {state === 'error' && <button type="button" className="vanta-chat-expression-tab min-h-11 rounded-full px-3 text-sm" onClick={onRetry}>Retry</button>}
        <button type="button" className="min-h-11 rounded-full bg-[var(--active-soft)] px-4 text-sm font-medium text-[var(--active)]" onClick={onUseLocal}>Browse VANTA packs</button>
      </div>
    </div>
  );
}
