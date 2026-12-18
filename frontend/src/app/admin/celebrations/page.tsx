'use client';
import { useEffect, useRef, useState } from 'react';
import { Gift, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { apiGet, apiPut } from '@/lib/apiClient';
import { celebrationPresets, type Celebration, type CelebrationConfig, type CelebrationKind } from '@/lib/celebrations';
import CelebrationCard from '@/components/celebrations/CelebrationCard';

const path = '/api/admin/celebrations';
const field = 'min-h-11 min-w-0 max-w-full w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)]';
const button = 'min-h-11 rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)] disabled:opacity-50';
type Draft = Omit<Celebration, 'countries'> & { countryText: string };
type DraftConfig = Omit<CelebrationConfig, 'celebrations'> & { celebrations: Draft[] };
const toDraft = (config: CelebrationConfig): DraftConfig => ({
  ...config, celebrations: config.celebrations.map(({ countries, ...event }) => ({ ...event, countryText: countries.join(', ') })),
});
const utc = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/.test(value)) return '';
  const date = new Date(value + 'Z');
  return Number.isFinite(date.getTime()) ? date.toISOString() : '';
};
const localValue = (value: string) => value.slice(0, 16);
function status(event: Draft, global: boolean) {
  if (!global || !event.enabled) return 'Disabled';
  if (!event.startsAt || !event.endsAt) return 'Incomplete';
  const now = Date.now();
  return now < Date.parse(event.startsAt) ? 'Scheduled' : now >= Date.parse(event.endsAt) ? 'Expired' : 'Active window';
}

export default function AdminCelebrationsPage() {
  const { token } = useAuth();
  const activeToken = useRef(token);
  activeToken.current = token;
  const [saved, setSaved] = useState<CelebrationConfig | null>(null);
  const [draft, setDraft] = useState<DraftConfig | null>(null);
  const [loadedToken, setLoadedToken] = useState<string | null>(null);
  const [preset, setPreset] = useState<CelebrationKind>('christmas');
  const [busy, setBusy] = useState(false);
  const transaction = useRef(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    setSaved(null); setDraft(null); setLoadedToken(null); setMessage(''); setError('');
    if (!token) return;
    const abort = new AbortController();
    apiGet<CelebrationConfig>(path, token, { skipCache: true, signal: abort.signal })
      .then(config => {
        if (abort.signal.aborted) return;
        setSaved(config); setDraft(toDraft(config)); setLoadedToken(token);
      }).catch(reason => { if (!abort.signal.aborted) setError(reason?.message || 'Unable to load celebrations.'); });
    return () => abort.abort();
  }, [token, reload]);

  const change = (id: string, patch: Partial<Draft>) =>
    setDraft(current => current && ({ ...current, celebrations: current.celebrations.map(event => event.id === id ? { ...event, ...patch } : event) }));
  const add = () => {
    if (!draft || draft.celebrations.length >= 50) return;
    const { title, greeting } = celebrationPresets[preset];
    const id = globalThis.crypto.randomUUID();
    setDraft({ ...draft, celebrations: [...draft.celebrations, { id, kind: preset, title, greeting, enabled: false, startsAt: '', endsAt: '', countryText: '' }] });
  };
  const write = async (config: CelebrationConfig, notice: string) => {
    if (!token || transaction.current || token !== loadedToken) return;
    const authorToken = token;
    transaction.current = true; setBusy(true); setError(''); setMessage('');
    try {
      const result = await apiPut<CelebrationConfig>(path, config, authorToken);
      if (activeToken.current !== authorToken) return;
      setSaved(result); setDraft(toDraft(result)); setMessage(notice);
    } catch (reason) {
      if (activeToken.current === authorToken) setError(reason instanceof Error ? reason.message : 'Unable to save. Reload before retrying if the result is uncertain.');
    } finally { transaction.current = false; setBusy(false); }
  };
  const submit = () => {
    if (!draft) return;
    for (const event of draft.celebrations) {
      if (!event.title.trim() || !event.greeting.trim() || !event.startsAt || !event.endsAt ||
          !(Date.parse(event.startsAt) < Date.parse(event.endsAt)) ||
          Date.parse(event.endsAt) - Date.parse(event.startsAt) > 366 * 86400000) {
        setMessage(''); setError('Check each event name, greeting and UTC date range (end after start, maximum 366 days).'); return;
      }
    }
    const celebrations = draft.celebrations.map(({ countryText, ...event }) => ({ ...event, countries: countryText.split(',').map(country => country.trim()).filter(Boolean) }));
    void write({ ...draft, celebrations }, 'Celebration configuration saved.');
  };

  const ready = !!draft && !!saved && loadedToken === token;
  return <div data-vanta-celebration-admin className="mx-auto max-w-5xl min-w-0 space-y-5 pb-16">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><div className="flex items-center gap-2"><Gift size={22} className="text-theme-accent-base" /><h1 className="text-xl font-semibold text-[var(--text-primary)]">Seasons &amp; Celebrations</h1></div>
      <p className="mt-1 max-w-2xl text-sm text-[var(--text-secondary)]">Schedule optional cultural, religious and festive greetings. Dates are UTC; confirm regional and lunar dates before publishing.</p></div>
      <button type="button" disabled={busy} onClick={() => setReload(value => value+1)} className={button + ' inline-flex items-center gap-2'}><RefreshCw size={15}/> Reload saved</button>
    </div>
    {message && <p role="status" className="rounded-lg border border-[var(--border)] p-3 text-sm">{message}</p>}
    {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm">{error}</p>}
    {!ready || !draft || !saved ? (!error && <p role="status">Loading celebrations…</p>) : <form onSubmit={event => { event.preventDefault(); submit(); }} className="space-y-5">
      <fieldset disabled={busy} className="min-w-0 space-y-5">
        <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="font-semibold">Platform celebrations</h2><p className="mt-1 text-xs text-[var(--text-secondary)]">Published: {saved.enabled ? 'Enabled' : 'Disabled'} · {saved.celebrations.length} saved events</p></div>
            {saved.enabled && <button type="button" className={button + ' border-red-500/50 text-red-300'} onClick={() => void write({ ...saved, enabled: false }, 'All celebrations disabled. Unsaved edits were discarded.')}>Disable all now</button>}
          </div>
          <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={draft.enabled} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} /> Enable scheduled celebrations after saving</label>
          <div className="flex flex-wrap items-end gap-2"><label className="min-w-0 flex-1 text-sm">Celebration template<select value={preset} onChange={event => setPreset(event.target.value as CelebrationKind)} className={field + ' mt-1'}>{Object.entries(celebrationPresets).map(([key, value]) => <option key={key} value={key}>{value.title}</option>)}</select></label>
          <button type="button" disabled={draft.celebrations.length >= 50} onClick={add} className={button + ' inline-flex items-center gap-2'}><Plus size={16}/> Add celebration</button></div>
        </section>
        {!draft.celebrations.length && <p className="text-sm text-[var(--text-secondary)]">No celebrations configured. Choose a template above to create one.</p>}
        {draft.celebrations.map(event => <section key={event.id} data-celebration-editor={event.id} className="min-w-0 space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="break-words font-semibold">{event.title || 'Untitled celebration'}</h2><p className="text-xs text-[var(--text-secondary)]">Draft status: {status(event, draft.enabled)}</p></div><button type="button" onClick={() => setDraft({ ...draft, celebrations: draft.celebrations.filter(row => row.id !== event.id) })} className={button + ' inline-flex items-center gap-1'} aria-label={'Remove ' + event.title}><Trash2 size={15}/> Remove</button></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">Name<input required maxLength={80} value={event.title} onChange={e => change(event.id, { title: e.target.value })} className={field + ' mt-1'}/></label>
            <label className="text-sm">Decoration<select value={event.kind} onChange={e => change(event.id, { kind: e.target.value as CelebrationKind })} className={field + ' mt-1'}>{Object.entries(celebrationPresets).map(([key, value]) => <option key={key} value={key}>{value.title}</option>)}</select></label>
            <label className="text-sm">Start (UTC)<input required type="datetime-local" value={localValue(event.startsAt)} onChange={e => change(event.id, { startsAt: utc(e.target.value) })} className={field + ' mt-1'}/></label>
            <label className="text-sm">End (UTC)<input required type="datetime-local" value={localValue(event.endsAt)} onChange={e => change(event.id, { endsAt: utc(e.target.value) })} className={field + ' mt-1'}/></label>
          </div>
          <label className="block text-sm">Greeting<input required maxLength={240} value={event.greeting} onChange={e => change(event.id, { greeting: e.target.value })} className={field + ' mt-1'}/></label>
          <label className="block text-sm">Eligible countries (optional)<input value={event.countryText} onChange={e => change(event.id, { countryText: e.target.value })} maxLength={4050} placeholder="NG, United States, China" className={field + ' mt-1'}/><span className="mt-1 block text-xs text-[var(--text-secondary)]">Separate country names or ISO codes with commas. Leave empty for all countries. Matching uses the user’s account country, not location tracking.</span></label>
          <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={event.enabled} onChange={e => change(event.id, { enabled: e.target.checked })}/> Enable this celebration</label>
          <div><h3 className="mb-2 text-xs font-medium text-[var(--text-secondary)]">User preview</h3><CelebrationCard event={event} preview /></div>
        </section>)}
        <div className="flex flex-wrap items-center justify-end gap-3"><p className="text-xs text-[var(--text-secondary)]">Changes, including removals, take effect only after saving.</p><button type="submit" className={button + ' bg-[var(--surface-active)] text-[var(--active-bright)]'}>{busy ? 'Saving…' : 'Save celebration configuration'}</button></div>
      </fieldset>
    </form>}
  </div>;
}
