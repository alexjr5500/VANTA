'use client';

import { useEffect, useState } from 'react';
import { MapPin, UserRoundPlus, X } from 'lucide-react';
import Avatar from '@/components/ui/Avatar';
import { apiGet } from '@/lib/apiClient';
import type { MentionUser } from '@/components/social/MentionSuggestions';

export default function PostAttachmentDetails({ token, people, location, onPeople, onLocation, disabled }: {
  token?: string | null; people: MentionUser[]; location: string;
  onPeople: (people: MentionUser[]) => void; onLocation: (location: string) => void; disabled: boolean;
}) {
  const [panel, setPanel] = useState<'people' | 'location' | null>(null);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<MentionUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setMatches([]); setError('');
    if (panel !== 'people' || !token || query.trim().length < 2) { setLoading(false); return; }
    let current = true;
    setLoading(true);
    const timer = window.setTimeout(() => {
      void apiGet<{ users?: MentionUser[] }>(`/api/search?q=${encodeURIComponent(query.trim().replace(/^@/, ''))}&type=users&limit=20`, token, { skipCache: true })
        .then(result => { if (current) setMatches(Array.isArray(result.users) ? result.users : []); })
        .catch(() => { if (current) setError('Could not find accounts. Try again.'); })
        .finally(() => { if (current) setLoading(false); });
    }, 250);
    return () => { current = false; window.clearTimeout(timer); };
  }, [panel, query, token]);
  return <section className="space-y-2" aria-label="Photo post details">
    <div className="flex flex-wrap gap-2 text-sm font-semibold text-theme-accent-base">
      <button type="button" disabled={disabled} onClick={() => setPanel(panel === 'people' ? null : 'people')} aria-expanded={panel === 'people'} className="flex min-h-11 items-center gap-2"><UserRoundPlus size={18} />{people.length ? `Tagged people (${people.length})` : 'Tag people'}</button>
      <button type="button" disabled={disabled} onClick={() => setPanel(panel === 'location' ? null : 'location')} aria-expanded={panel === 'location'} className="flex min-h-11 min-w-0 items-center gap-2"><MapPin size={18} className="shrink-0" /><span className="truncate">{location || 'Add location'}</span></button>
    </div>
    {people.length > 0 && <div className="flex flex-wrap gap-1">{people.map(person => <button type="button" key={person.id} disabled={disabled} onClick={() => onPeople(people.filter(item => item.id !== person.id))} aria-label={`Remove tag @${person.username}`} className="flex min-h-10 items-center gap-1 rounded-full border border-[var(--border)] px-3 text-xs">@{person.username}<X size={14} /></button>)}</div>}
    {panel === 'people' && <div className="space-y-2 rounded-xl border border-[var(--border)] p-3">
      <label className="block text-sm font-semibold">Search accounts<input disabled={disabled} value={query} onChange={event => setQuery(event.target.value)} maxLength={80} placeholder="Name or username" className="mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-normal" /></label>
      <p className="text-xs text-[var(--text-muted)]">Up to 10 people. Account tagging permissions apply.</p>
      {loading && <p role="status" className="text-xs">Searching…</p>}
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      {!loading && query.trim().length >= 2 && !matches.length && !error && <p className="text-xs">No matching accounts</p>}
      <div className="max-h-52 overflow-y-auto">{matches.map(person => <button type="button" key={person.id} disabled={disabled || people.length >= 10 || people.some(item => item.id === person.id)} onClick={() => onPeople([...people, person])} className="flex min-h-12 w-full items-center gap-2 text-left disabled:opacity-40"><Avatar userId={person.id} name={person.fullName || person.username} src={person.avatar} alt={person.username} size="sm" /><span className="min-w-0 flex-1 truncate text-sm">{person.fullName || person.username} <span className="text-xs text-[var(--text-muted)]">@{person.username}</span></span></button>)}</div>
      <button type="button" onClick={() => setPanel(null)} className="min-h-10 rounded-full bg-theme-accent-base px-4 text-sm font-bold text-black">Done</button>
    </div>}
    {panel === 'location' && <div className="space-y-2 rounded-xl border border-[var(--border)] p-3">
      <label className="block text-sm font-semibold">Public location label<input disabled={disabled} maxLength={120} value={location} onChange={event => onLocation(event.target.value)} placeholder="City, venue or place" className="mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-normal" /></label>
      <p className="text-xs text-[var(--text-muted)]">This label is visible on your post. Device location is not collected.</p>
      <div className="flex gap-3"><button type="button" disabled={disabled} onClick={() => onLocation('')} className="min-h-10 text-sm">Remove</button><button type="button" onClick={() => setPanel(null)} className="min-h-10 rounded-full bg-theme-accent-base px-4 text-sm font-bold text-black">Done</button></div>
    </div>}
  </section>;
}
