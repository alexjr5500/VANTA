'use client';

import { useEffect, useState } from 'react';
import { Phone, Video, RefreshCw, ArrowDownLeft, ArrowUpRight, PhoneMissed } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { SettingsGroup } from '@/components/settings/SettingsUI';
import { useAuth } from '@/context/AuthContext';
import { apiGet } from '@/lib/apiClient';

type CallItem = { id: string; username: string; direction: 'incoming' | 'outgoing'; type: string; status: string; createdAt: string; durationSeconds: number | null };
const labels: Record<string, string> = { RINGING: 'Ringing', ANSWERED: 'Answered', CANCELLED: 'Cancelled', DECLINED: 'Declined', ENDED: 'Ended', EXPIRED: 'Missed', UNREACHABLE: 'Unreachable' };

export default function HistoryPage() {
  const { token } = useAuth();
  const [items, setItems] = useState<CallItem[]>([]);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'all' | 'incoming' | 'outgoing' | 'missed'>('all');
  const visible = items.filter(item => filter === 'all' || (filter === 'missed' ? item.status === 'EXPIRED' || item.status === 'MISSED' : item.direction === filter));
  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setItems([]);
    if (!token) { setLoading(false); return; }
    apiGet<{ items: CallItem[] }>('/api/calls/history', token, { skipCache: true })
      .then(data => { if (active) setItems(data.items); })
      .catch(() => { if (active) setError('Could not load call history. Try again.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, revision]);

  return (
    <div className="space-y-5 pb-24">
      <PageHeader sticky bleed title="Call history" back="/settings/chat" />
      <p className="text-sm opacity-70">Your 50 most recent recorded incoming and outgoing calls.</p>
      <div role="group" aria-label="Filter call history" className="flex flex-wrap gap-2">{([["all","All"],["incoming","Incoming"],["outgoing","Outgoing"],["missed","Missed"]] as const).map(([id,label]) => <button key={id} type="button" onClick={() => setFilter(id)} aria-pressed={filter === id} className="min-h-11 rounded-full border border-theme-accent-base/25 px-3 text-sm font-medium aria-pressed:bg-theme-accent-base aria-pressed:text-[var(--active-foreground)]">{label}</button>)}</div>
      <SettingsGroup right={<button type="button" aria-label="Refresh call history" onClick={() => setRevision(value => value + 1)} disabled={loading} className="grid min-h-11 min-w-11 place-items-center text-theme-accent-base"><RefreshCw size={18} /></button>} title="Recent calls">
        {loading ? <p role="status" className="p-4 text-sm">Loading calls…</p> : error ? <p role="alert" className="p-4 text-sm text-red-400">{error}</p> : visible.length === 0 ? <p className="p-4 text-sm opacity-70">{items.length ? 'No calls match this filter.' : 'No recorded calls yet.'}</p> : visible.map(item => {
          const Icon = item.type === 'VIDEO' ? Video : Phone;
          const missed = item.status === 'EXPIRED' || item.status === 'MISSED';
          const Direction = missed ? PhoneMissed : item.direction === 'incoming' ? ArrowDownLeft : ArrowUpRight;
          return <div key={item.id} className="flex items-center gap-3 px-4 py-3">
            <span className="relative grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-theme-accent-base/10 text-theme-accent-base"><Icon size={21} aria-hidden="true"/><Direction size={13} className={missed ? "absolute bottom-0.5 right-0.5 text-red-500" : "absolute bottom-0.5 right-0.5"} aria-hidden="true"/></span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">@{item.username}</p>
              <p className="text-xs opacity-70">{item.direction === 'incoming' ? 'Incoming' : 'Outgoing'} · {item.type === 'VIDEO' ? 'Video' : 'Audio'} · {missed ? 'Missed' : labels[item.status] || item.status}</p>
              <p className="text-xs opacity-65">{new Date(item.createdAt).toLocaleString()}</p>
            </div>
            {item.durationSeconds !== null && <span className="text-xs tabular-nums opacity-75">{Math.floor(item.durationSeconds / 60)}:{String(item.durationSeconds % 60).padStart(2,'0')}</span>}
          </div>;
        })}
      </SettingsGroup>
    </div>
  );
}
