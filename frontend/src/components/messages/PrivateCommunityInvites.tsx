'use client';

import { useEffect, useState } from 'react';
import { Copy, Lock, Loader2 } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { apiGet, apiPost, apiDelete } from '@/lib/apiClient';

type Invitation = { id: string; expiresAt: string; revokedAt: string | null; acceptedAt: string | null; targetUser: { username: string } };
const action = 'flex min-h-11 items-center justify-center gap-2 rounded-lg bg-theme-accent-classic px-3 text-sm font-semibold text-black disabled:opacity-60';
export default function PrivateCommunityInvites({ kind, entityId }: { kind: 'group' | 'channel'; entityId: string }) {
  const { token } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState('');
  const [hours, setHours] = useState(24);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [items, setItems] = useState<Invitation[]>([]);
  const [created, setCreated] = useState<{ id: string; shareUrl: string } | null>(null);
  const endpoint = '/api/communities/manage/' + kind + '/' + encodeURIComponent(entityId) + '/invites';
  useEffect(() => {
    if (!open || !token) return;
    let current = true;
    setLoading(true);
    setError(false);
    apiGet<Invitation[]>(endpoint, token, { skipCache: true })
      .then(data => { if (current) setItems(data); })
      .catch(() => { if (current) setError(true); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [open, token, endpoint, attempt]);

  const generate = async () => {
    if (!token || busy) return;
    setBusy(true);
    setCreated(null);
    try {
      const result = await apiPost<{ id: string; shareUrl: string }>(endpoint, { username: username.trim().replace(/^@/, ''), hours }, token, undefined, { noRetry: true });
      setCreated(result);
      setUsername('');
      setAttempt(n => n + 1);
    } catch {
      toast.error('Invitation unavailable', 'Check the username, membership and recipient privacy settings.');
    } finally { setBusy(false); }
  };
  const revoke = async (id: string) => {
    if (!token || busy) return;
    setBusy(true);
    try {
      await apiDelete(endpoint + '/' + encodeURIComponent(id), token);
      setCreated(value => value?.id === id ? null : value);
      setAttempt(n => n + 1);
      toast.success('Invitation revoked');
    } catch { toast.error('Could not revoke invitation'); }
    finally { setBusy(false); }
  };
  const copy = async () => {
    if (!created) return;
    try { await navigator.clipboard.writeText(created.shareUrl); toast.success('Private invitation copied'); }
    catch { toast.error('Could not copy link', 'Select and copy the link below.'); }
  };

  return <div className="border-t border-white/[0.07]">
    <button type="button" aria-expanded={open} onClick={() => { setOpen(value => !value); setCreated(null); }} className="flex min-h-12 w-full items-center gap-3 px-4 text-left text-sm text-white/85"><Lock size={18} className="text-theme-accent-classic"/>Private invitation links</button>
    {open && <div className="space-y-3 px-4 pb-4 text-sm text-white/85">
      <p className="text-xs leading-5 text-white/70">Create a one-time invitation for a specific VANTA account. Forwarding the link will not grant access to another account.</p>
      <label className="block text-xs">Recipient username<input value={username} onChange={event => setUsername(event.target.value)} placeholder="@username" autoComplete="off" maxLength={31} className="mt-1 min-h-11 w-full rounded-lg border border-white/15 bg-[#101012] px-3 text-white"/></label>
      <label className="block text-xs">Link expiration<select value={hours} onChange={event => setHours(Number(event.target.value))} className="mt-1 min-h-11 w-full rounded-lg border border-white/15 bg-[#101012] px-3 text-white"><option value={1}>1 hour</option><option value={24}>24 hours</option><option value={72}>3 days</option><option value={168}>7 days</option></select></label>
      <button type="button" disabled={busy || !username.trim()} onClick={() => void generate()} className={action + ' w-full'}>Generate private invitation</button>
      {created && <div className="space-y-2"><p className="select-all break-all text-xs text-theme-accent-light">{created.shareUrl}</p><button type="button" onClick={() => void copy()} className={action + ' w-full'}><Copy size={15}/>Copy link</button><p className="text-xs text-white/65">Copy now. The link cannot be retrieved later; creating a new one revokes the old link.</p></div>}
      <h4 className="pt-2 font-semibold">Recent invitations</h4>
      {loading && <Loader2 size={18} className="animate-spin" aria-label="Loading invitations"/>}
      {error && <button type="button" onClick={() => setAttempt(n => n + 1)} className="text-xs text-theme-accent-light">Unable to load invitations. Retry</button>}
      {!loading && !error && items.length === 0 && <p className="text-xs text-white/65">No invitations yet.</p>}
      {!loading && !error && items.map(item => {
        const status = item.acceptedAt ? 'Accepted' : item.revokedAt ? 'Revoked' : Date.parse(item.expiresAt) <= Date.now() ? 'Expired' : 'Active';
        return <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 p-3"><div className="min-w-0 break-all"><p>@{item.targetUser.username}</p><p className="text-xs text-white/65">{status} · {new Date(item.expiresAt).toLocaleString()}</p></div>{status === 'Active' && <button type="button" disabled={busy} onClick={() => void revoke(item.id)} className="min-h-11 rounded-lg border border-red-400/40 px-3 text-xs text-red-300 disabled:opacity-60">Revoke</button>}</div>;
      })}
    </div>}
  </div>;
}
