'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Shield, Smartphone, Laptop, Clock, RefreshCw, ChevronRight, LogOut } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { apiDelete, apiGet } from '@/lib/apiClient';
import ConsolePanel from '@/components/console/Panel';
import { ConsoleErrorState, ConsoleEmptyState, SkeletonRows } from '@/components/console/States';
import { describeActivity, describeDevice, displayNetwork, isLoginActivity, isMobileDevice, securityDate, type AccountSession, type SecurityActivity } from '@/lib/securityActivity';

export default function SecurityPage() {
  const { token, user, isLoading, isRefreshing, getAccessToken } = useAuth();
  const [sessions, setSessions] = useState<AccountSession[] | null>(null);
  const [logs, setLogs] = useState<SecurityActivity[] | null>(null);
  const [twoFactor, setTwoFactor] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const request = useRef<AbortController | null>(null);
  const owner = useRef(user?.id);
  owner.current = user?.id;
  const mutation = useRef(false);

  const load = useCallback(async () => {
    if (!token || !user?.id || isLoading || isRefreshing) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const current = () => !controller.signal.aborted && owner.current === user.id && getAccessToken() === token;
    setLoading(true);
    const options = { skipCache: true, signal: controller.signal };
    const [s, l, t] = await Promise.allSettled([
      apiGet<{ sessions: AccountSession[] }>('/api/settings/sessions', token, options),
      apiGet<{ logs: SecurityActivity[] }>('/api/settings/security-logs', token, options),
      apiGet<{ enabled: boolean }>('/api/auth/2fa/status', token, options),
    ]);
    if (!current()) return;
    setSessions(s.status === 'fulfilled' && Array.isArray(s.value.sessions) ? s.value.sessions : null);
    setLogs(l.status === 'fulfilled' && Array.isArray(l.value.logs) ? l.value.logs.filter(row => isLoginActivity(row.action)) : null);
    setTwoFactor(t.status === 'fulfilled' && typeof t.value.enabled === 'boolean' ? t.value.enabled : null);
    setLoading(false);
  }, [token, user?.id, isLoading, isRefreshing, getAccessToken]);

  useEffect(() => {
    setSessions(null); setLogs(null); setTwoFactor(null); setConfirm(null); setFeedback(null);
  }, [user?.id]);
  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);

  const revoke = async (id: string) => {
    if (!token || !user?.id || mutation.current || isRefreshing || !sessions?.some(row => !row.isCurrent && (id === 'others' || row.id === id))) return;
    mutation.current = true;
    const uid = user.id;
    setBusy(id); setConfirm(null); setFeedback(null);
    try {
      await apiDelete(id === 'others' ? '/api/settings/sessions' : '/api/settings/sessions/' + encodeURIComponent(id), token);
      if (owner.current !== uid) return;
      setFeedback({ error: false, text: id === 'others' ? 'Other sessions signed out.' : 'Session signed out.' });
    } catch {
      if (owner.current === uid) setFeedback({ error: true, text: 'Could not confirm sign-out. Refresh and try again.' });
    } finally {
      mutation.current = false;
      if (owner.current === uid) { setBusy(null); await load(); }
    }
  };
  const ordered = [...(sessions || [])].sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent));
  const hasOthers = ordered.some(row => !row.isCurrent);
  const pending = loading || isLoading || isRefreshing;
  return (
    <div className="w-full min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 text-sm text-console-text-2">Review your devices and account access.</p>
        <button type="button" onClick={() => void load()} disabled={pending || !!busy} className="vc-focus inline-flex min-h-11 items-center gap-2 rounded-lg border border-console-border px-3 text-xs font-semibold disabled:opacity-50"><RefreshCw size={15} className={pending ? 'animate-spin' : ''} /> Refresh</button>
      </div>
      <section className="vc-panel flex flex-wrap items-center gap-3 p-4">
        <Shield size={23} className="shrink-0 text-console-gold" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">Two-factor authentication</h2>
          <p className="mt-1 text-xs text-console-text-2">{pending ? 'Checking status…' : twoFactor === null ? 'Status unavailable' : twoFactor ? 'Enabled' : 'Not enabled'}</p>
        </div>
        <Link href="/settings/security" className="vc-focus inline-flex min-h-11 items-center gap-1 rounded-lg border border-console-border px-3 text-xs font-medium">Manage <ChevronRight size={14} /></Link>
      </section>
      <ConsolePanel title="Active sessions" description={sessions ? sessions.length + ' signed-in sessions' : 'Your currently valid sign-ins'} bodyClassName="p-0">
        {feedback && <p role={feedback.error ? 'alert' : 'status'} className={'px-4 py-2 text-sm ' + (feedback.error ? 'text-console-danger' : 'text-console-success')}>{feedback.text}</p>}
        {pending ? <SkeletonRows rows={3} /> : sessions === null ? <ConsoleErrorState title="Sessions unavailable" onRetry={() => void load()} /> : !ordered.length ? <ConsoleEmptyState title="No sessions returned" description="Refresh to check your active sessions." /> : (
          <ul className="divide-y divide-console-border">
            {ordered.map(row => {
              const Device = isMobileDevice(row.userAgent) ? Smartphone : Laptop;
              return <li key={row.id} className="flex flex-wrap items-start gap-3 p-4">
                <Device size={21} className="mt-1 shrink-0 text-console-text-3" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold">{describeDevice(row.userAgent)}</p>{row.isCurrent && <span className="rounded bg-console-success-soft px-2 py-0.5 text-xs text-console-success">This session</span>}</div>
                  <p className="mt-1 text-xs text-console-text-2">{displayNetwork(row.ipAddress)}</p>
                  <p className="mt-1 text-xs text-console-text-2">Last active: {securityDate(row.lastActiveAt || row.createdAt)}</p>
                  <p className="mt-1 text-xs text-console-text-3">Signed in: {securityDate(row.createdAt)}</p>
                </div>
                {!row.isCurrent && <button type="button" disabled={!!busy || confirm !== null} onClick={() => setConfirm(row.id)} className="vc-focus min-h-11 rounded-lg border border-console-border px-3 text-xs font-semibold text-console-danger disabled:opacity-50">Sign out</button>}
              </li>;
            })}
          </ul>
        )}
        {hasOthers && !pending && <div className="border-t border-console-border p-4"><button type="button" disabled={!!busy || confirm !== null} onClick={() => setConfirm('others')} className="vc-focus flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-console-border text-sm font-semibold text-console-danger disabled:opacity-50"><LogOut size={16} /> Sign out other sessions</button></div>}
        {confirm && <div role="alert" className="border-t border-console-border p-4">
          <p className="text-sm font-medium">{confirm === 'others' ? 'Sign out every other session?' : 'Sign out this session?'}</p>
          <p className="mt-1 text-xs text-console-text-2">Your current session will stay signed in.</p>
          <div className="mt-3 flex flex-wrap gap-2"><button type="button" onClick={() => setConfirm(null)} className="vc-focus min-h-11 flex-1 rounded-lg border border-console-border px-3 text-sm">Cancel</button><button type="button" disabled={!!busy || pending} onClick={() => void revoke(confirm)} className="vc-focus min-h-11 flex-1 rounded-lg bg-console-danger px-3 text-sm font-semibold text-white">Confirm sign-out</button></div>
        </div>}
      </ConsolePanel>
      <ConsolePanel title="Login and security activity" description="Recent account events, not network reconnects." bodyClassName="p-0">
        {pending ? <SkeletonRows rows={4} /> : logs === null ? <ConsoleErrorState title="Activity unavailable" onRetry={() => void load()} /> : !logs.length ? <ConsoleEmptyState icon={<Clock size={19} />} title="No recent account activity" /> : <ul className="divide-y divide-console-border">{logs.map(log => <li key={log.id} className="flex items-start gap-3 p-4"><Clock size={17} className="mt-0.5 shrink-0 text-console-text-3" aria-hidden /><div className="min-w-0 flex-1"><p className="text-sm font-medium">{describeActivity(log.action)}</p><p className="mt-1 text-xs text-console-text-2">{securityDate(log.createdAt)}</p>{log.userAgent && <p className="mt-1 text-xs text-console-text-3">{describeDevice(log.userAgent)}</p>}</div></li>)}</ul>}
      </ConsolePanel>
    </div>
  );
}
