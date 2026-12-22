'use client';

import { useEffect, useState } from 'react';
import { CalendarClock, Check, ListPlus, MapPin, Plus, X } from 'lucide-react';
import { apiGet, apiPut, apiDelete } from '@/lib/apiClient';
import { blockSuspendedAction } from '@/lib/suspensionActions';

export type Options = { choices?: string[]; hours?: number; time?: string; location?: string };
export type PollState = { choice: number | null; total: number; counts: number[] | null; closed: boolean };

export function replyPayload(draft: Options, content: string, attachments: number) {
  const { choices, hours, time, location } = draft;
  const place = location?.trim();
  if (location !== undefined && !place) throw new Error('Enter a place or remove the location.');
  const pollOptions = choices?.map(item => item.trim().replace(/\s+/g, ' '));
  if (pollOptions && (!content || pollOptions.some(item => !item) ||
    new Set(pollOptions.map(item => item.normalize('NFKC').toLowerCase())).size !== pollOptions.length)) {
    throw new Error('Write a question and fill in distinct poll choices.');
  }
  if (time !== undefined && attachments) throw new Error('Remove attachments or turn off scheduling.');
  const date = time !== undefined ? new Date(time) : null;
  if (date && (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now() || date.getTime() > Date.now() + 30 * 86400000)) {
    throw new Error('Choose a future time within 30 days.');
  }
  return { place, pollOptions, pollHours: pollOptions ? hours ?? 24 : undefined, sendAt: date?.toISOString() };
}

type Props = { draft: Options; change: (next: Options) => void; disabled: boolean };
export function ToolButtons({ draft, change, disabled }: Props) {
  const cls = 'grid h-10 w-9 shrink-0 place-items-center rounded-full aria-pressed:bg-white/10 disabled:opacity-40';
  return <>
    <button type="button" disabled={disabled} className={cls} aria-label="Poll" aria-pressed={!!draft.choices}
      onClick={() => change({ ...draft, choices: draft.choices ? undefined : ['', ''] })}><ListPlus size={20}/></button>
    <button type="button" disabled={disabled} className={cls} aria-label="Schedule reply" aria-pressed={draft.time !== undefined}
      onClick={() => change({ ...draft, time: draft.time === undefined ? '' : undefined })}><CalendarClock size={19}/></button>
    <button type="button" disabled={disabled} className={cls} aria-label="Location" aria-pressed={draft.location !== undefined}
      onClick={() => change({ ...draft, location: draft.location === undefined ? '' : undefined })}><MapPin size={19}/></button>
  </>;
}

type Scheduled = { id: string; content: string; sendAt: string; attempts: number; place?: string; pollOptions: string[] };
function ScheduledList({ token, postId }: { token: string; postId: string }) {
  const path = '/api/feed/' + encodeURIComponent(postId) + '/scheduled-replies';
  const [rows, setRows] = useState<Scheduled[]>([]);
  const [status, setStatus] = useState('loading');
  const [confirm, setConfirm] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let stale = false;
    apiGet<{ items: Scheduled[] }>(path, token, { skipCache: true }).then(result => {
      if (!stale) { setRows(result.items); setStatus('ready'); }
    }).catch(() => { if (!stale) setStatus('error'); });
    return () => { stale = true; };
  }, [path, token, refresh]);
  const cancel = async (id: string) => {
    if (confirm !== id) { setConfirm(id); return; }
    setStatus('busy');
    try {
      await apiDelete(path + '/' + encodeURIComponent(id), token);
      setRows(prev => prev.filter(row => row.id !== id));
      setStatus('ready');
    } catch { setStatus('error'); }
    finally { setConfirm(''); }
  };
  return <div className="text-xs">
    <p className="mt-3 font-semibold">Your scheduled replies on this post</p>
    {status === 'error' ? <button type="button" onClick={() => setRefresh(v => v + 1)} className="py-2">Couldn’t update. Refresh</button>
      : status === 'loading' ? <p>Loading…</p> : !rows.length ? <p className="py-1 opacity-70">None scheduled</p> :
      rows.map(row => <div key={row.id} className="py-2">
        <p className="line-clamp-2 break-words text-sm">{row.content}</p>
        <p className="opacity-70">{row.attempts >= 3 ? 'Not sent' : new Date(row.sendAt).toLocaleString()}{row.place && ' · ' + row.place}{!!row.pollOptions.length && ' · Poll'}</p>
        <button type="button" className="min-h-9 text-theme-accent-warm" disabled={status === 'busy'} onClick={() => void cancel(row.id)}>
          {confirm === row.id ? 'Confirm cancellation' : row.attempts >= 3 ? 'Remove' : 'Cancel reply'}
        </button>
        {confirm === row.id && <button type="button" className="ml-4" onClick={() => setConfirm('')}>Keep</button>}
      </div>)}
  </div>;
}

export function ReplyFields({ draft, change, disabled, token, postId }: Props & { token: string; postId: string }) {
  const { choices, location, time } = draft;
  const field = 'min-h-10 w-full min-w-0 rounded-lg bg-[var(--surface)] px-3 text-base text-white';
  return <fieldset disabled={disabled} className="min-w-0 basis-full space-y-3 pb-2 text-sm">
    {choices && <div className="space-y-2">
      <div className="flex items-center justify-between"><strong>Poll</strong>
        <button type="button" aria-label="Remove poll" onClick={() => change({ ...draft, choices: undefined })}><X size={18}/></button></div>
      {choices.map((choice, i) => <div key={i} className="flex items-center">
        <input className={field} placeholder={'Choice ' + (i+1)} aria-label={'Choice ' + (i+1)} maxLength={50} value={choice}
          onChange={e => change({ ...draft, choices: choices.map((old,j) => i === j ? e.target.value : old) })}/>
        {i >= 2 && <button type="button" className="p-2" aria-label={'Remove choice ' + (i+1)} onClick={() => change({ ...draft, choices: choices.filter((_,j) => i !== j) })}><X size={16}/></button>}
      </div>)}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {choices.length < 4 && <button type="button" className="flex min-h-10 items-center gap-1 text-theme-accent-warm" onClick={() => change({ ...draft, choices: [...choices,''] })}><Plus size={16}/>Add choice</button>}
        <select aria-label="Poll duration" className="min-h-10 rounded-lg bg-[var(--surface)] px-2" value={draft.hours ?? 24} onChange={e => change({ ...draft, hours: Number(e.target.value) })}>
          {[1,6,24,72,168].map(h => <option key={h} value={h}>{h < 24 ? h + (h === 1 ? ' hour' : ' hours') : h/24 + (h === 24 ? ' day' : ' days')}</option>)}
        </select>
      </div>
    </div>}
    {location !== undefined && <div>
      <label>Place visible with your reply<input className={field} maxLength={80} value={location} placeholder="City or landmark" onChange={e => change({ ...draft, location: e.target.value })}/></label>
      <button type="button" className="min-h-9 text-theme-accent-warm" onClick={() => change({ ...draft, location: undefined })}>Remove location</button>
    </div>}
    {time !== undefined && <div>
      <label>Send within 30 days · {Intl.DateTimeFormat().resolvedOptions().timeZone}
        <input className={field} type="datetime-local" value={time} onChange={e => change({ ...draft, time: e.target.value })}/>
      </label>
      <p className="mt-1 text-xs opacity-75">Photos, videos and GIFs can only be sent immediately.</p>
      <button type="button" className="min-h-9 text-theme-accent-warm" onClick={() => change({ ...draft, time: undefined })}>Turn off scheduling</button>
      <ScheduledList token={token} postId={postId}/>
    </div>}
  </fieldset>;
}

export function ReplyPoll({ token, path, choices, end, cache }: {
  token: string; path: string; choices: string[]; end: string; cache: Map<string, PollState>;
}) {
  const [result, setResult] = useState(cache.get(path));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let stale = false;
    const fetchResult = () => {
      void apiGet<PollState>(path, token, { skipCache: true }).then(data => {
        if (!stale) { cache.set(path, data); setResult(data); setError(false); }
      }).catch(() => { if (!stale) setError(true); });
    };
    const wait = new Date(end).getTime() - Date.now();
    if (!cache.has(path) || retry || (wait <= 0 && !cache.get(path)?.closed)) fetchResult();
    const timer = !cache.get(path)?.closed && wait > 0 ? setTimeout(fetchResult, wait + 1000) : undefined;
    return () => { stale = true; clearTimeout(timer); };
  }, [path, token, end, cache, retry]);
  const vote = async (choice: number) => {
    if (busy || blockSuspendedAction()) return;
    setBusy(true);
    try {
      const data = await apiPut<PollState>(path, { choice }, token);
      cache.set(path, data); setResult(data); setError(false);
    } catch { setError(true); }
    finally { setBusy(false); }
  };
  return <div role="group" aria-label="Reply poll" className="mt-2 space-y-1.5 text-sm" onClick={e => e.stopPropagation()}>
    {choices.map((choice,i) => {
      const percent = result?.counts && result.total ? Math.round(100 * result.counts[i] / result.total) : 0;
      return <button key={i} type="button" disabled={busy || !result || result.closed || result.choice !== null}
        className="relative flex min-h-10 w-full items-center justify-between gap-2 overflow-hidden rounded-lg bg-[var(--surface)] px-3 text-left"
        onClick={() => void vote(i)}>
        {result?.counts && <span className="absolute inset-y-0 left-0 bg-theme-accent-base/20" style={{ width: percent + '%' }}/>}
        <span className="relative break-words [overflow-wrap:anywhere]">{choice} {result?.choice === i && <Check size={14} aria-label="Your vote" className="inline text-theme-accent-warm"/>}</span>
        {result?.counts && <span className="relative">{percent}%</span>}
      </button>;
    })}
    <button type="button" className="text-xs text-white/65" onClick={() => setRetry(v => v+1)}>
      {error ? 'Unable to update. Retry' : result ? result.total + (result.total === 1 ? ' vote' : ' votes') + ' · ' + (result.closed ? 'Closed' : 'Ends ' + new Date(end).toLocaleString()) + ' · Refresh' : 'Loading poll…'}
    </button>
  </div>;
}
