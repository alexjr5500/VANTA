'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { authLogin, authComplete2FALogin, authLogout } from '@/lib/authApi';
import { deviceAccountsEligible, loadDeviceRoster, enrollDeviceAccount, removeDeviceAccount, DEVICE_ACCOUNT_SWITCH_PILOT, OPEN_DEVICE_ACCOUNTS, type DeviceRoster } from '@/lib/deviceAccountApi';
import AccountSwitcher from './AccountSwitcher';
import { canPilotSwitch, noExistingBrowserPush } from '@/lib/deviceSwitchPilot';

export default function DeviceAccountHost() {
  const { user, getAccessToken, switchPilotAccount } = useAuth();
  const [pilotReady, setPilotReady] = useState(false);
  const id = user?.id;
  const eligible = deviceAccountsEligible(user);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [roster, setRoster] = useState<DeviceRoster | null>(null);
  const [challenge, setChallenge] = useState<{ userId: string; token: string } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const generation = useRef(0);
  const locked = useRef(false);
  useEffect(() => {
    generation.current++;
    setOpen(false); setAdding(false); setRoster(null); setChallenge(null); setError(null);
  }, [id, eligible]);
  const refresh = useCallback(async () => {
    const token = getAccessToken();
    if (!token || !id) return;
    const current = generation.current;
    const next = await loadDeviceRoster(token);
    if (current !== generation.current) return;
    if (next.activeId !== id) throw new Error('Account changed');
    setRoster(next);
    setPilotReady(DEVICE_ACCOUNT_SWITCH_PILOT && canPilotSwitch() && await noExistingBrowserPush());
  }, [getAccessToken, id]);
  const execute = useCallback(async (work: () => Promise<void>) => {
    if (locked.current || !eligible) return;
    locked.current = true; setBusy(true); setError(null);
    const current = generation.current;
    try { await work(); }
    catch { if (current === generation.current) setError('Account operation unavailable. Check your sign-in and retry.'); }
    finally { locked.current = false; setBusy(false); }
  }, [eligible]);
  useEffect(() => {
    const show = () => {
      if (!eligible || locked.current) return;
      setOpen(true); setRoster(null);
      void execute(refresh);
    };
    window.addEventListener(OPEN_DEVICE_ACCOUNTS, show);
    return () => window.removeEventListener(OPEN_DEVICE_ACCOUNTS, show);
  }, [eligible, execute, refresh]);
  useEffect(() => {
    const node = dialog.current;
    if (adding && node && !node.open) node.showModal();
    if (!adding && node?.open) node.close();
  }, [adding]);
  const closeAdd = () => { setAdding(false); setChallenge(null); setError(null); };
  if (!eligible || !id) return null;
  return <>
    <AccountSwitcher open={open && !adding} accounts={roster?.accounts ?? []} activeId={id} busy={busy} error={error} switchingEnabled={pilotReady && Boolean(roster?.switchableIds?.length)}
      onClose={() => { if (!busy) setOpen(false); }}
      onAdd={() => { setError(null); setAdding(true); }}
      onSwitch={target => void execute(async () => {
        if (!pilotReady || !roster?.switchableIds?.includes(target)) throw new Error('Switch unavailable');
        await switchPilotAccount(target);
      })}
      onRemove={target => void execute(async () => {
        const token = getAccessToken(); if (!token) throw new Error('No session');
        await removeDeviceAccount(token, target); await refresh();
      })} />
    <dialog ref={dialog} aria-label="Add another account" onCancel={e => { e.preventDefault(); if (!busy) closeAdd(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-4 text-[var(--foreground)] backdrop:bg-black/50">
      {adding && <form className="space-y-3" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const current = generation.current;
        const source = getAccessToken();
        if (!source) return;
        void execute(async () => {
          const result = challenge
            ? await authComplete2FALogin(challenge.userId, challenge.token, String(data.get('code') ?? ''))
            : await authLogin({ identifier: String(data.get('identifier') ?? ''), password: String(data.get('password') ?? '') });
          form.reset();
          if (current !== generation.current || source !== getAccessToken()) {
            if (result.token && result.token !== source && result.token !== getAccessToken()) await authLogout(result.token).catch(() => {});
            return;
          }
          if (result.requiresTwoFactor && result.userId && result.twoFactorChallenge) {
            setChallenge({ userId: result.userId, token: result.twoFactorChallenge }); return;
          }
          if (!result.token || !result.user || result.user.id === id) {
            if (result.token && result.token !== source) await authLogout(result.token).catch(() => {});
            throw new Error('Invalid candidate');
          }
          // Candidate credentials never enter the global AuthProvider or localStorage.
          // An ambiguous enrollment response must not automatically revoke a possibly enrolled session.
          await enrollDeviceAccount(source, result.token);
          closeAdd(); await refresh();
        });
      }}>
        <h2 className="text-lg font-semibold">Add another account</h2>
        {challenge ? <label className="block">Two-factor code<input name="code" required autoComplete="one-time-code" className="block w-full rounded-lg border border-[var(--border-strong)] bg-transparent p-3" /></label> :
          <><label className="block">Email or username<input name="identifier" required autoComplete="username" className="block w-full rounded-lg border border-[var(--border-strong)] bg-transparent p-3" /></label>
          <label className="block">Password<input name="password" type="password" required autoComplete="current-password" className="block w-full rounded-lg border border-[var(--border-strong)] bg-transparent p-3" /></label></>}
        {error && <p role="alert" className="text-sm">{error}</p>}
        <p className="text-xs text-[var(--text-secondary)]">Preview: switching is restricted to approved browser test accounts without push registration.</p>
        <div className="flex justify-end gap-3"><button type="button" disabled={busy} onClick={closeAdd} className="min-h-11 px-3">Cancel</button><button disabled={busy} type="submit" className="min-h-11 px-3 font-semibold text-[var(--vanta-gold)]">{busy ? 'Working…' : 'Continue'}</button></div>
      </form>}
    </dialog>
  </>;
}
