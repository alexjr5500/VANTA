'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, X, LoaderCircle } from 'lucide-react';
import { accountRoster, canAddDeviceAccount, MAX_DEVICE_ACCOUNTS } from '@/lib/accountSwitching';
import type { DeviceAccount } from '@/lib/accountSwitching';
import Avatar from '@/components/ui/Avatar';

type Props = {
  open: boolean;
  accounts: readonly DeviceAccount[];
  activeId: string;
  busy: boolean;
  loading?: boolean;
  onRetry?: () => void;
  reconnectNeeded?: boolean;
  onReconnect?: () => void;
  switchingEnabled?: boolean;
  switchableIds?: readonly string[];
  error?: string | null;
  onClose: () => void;
  onSwitch: (id: string) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
};

/** Shared presentation for the profile, navigation and Settings entry points.
 * Callbacks belong to the authenticated session coordinator, never the dialog.
 */
export default function AccountSwitcher({ open, accounts, activeId, busy, loading = false, onRetry, reconnectNeeded = false, onReconnect, switchingEnabled = false, switchableIds, error, onClose, onSwitch, onAdd, onRemove }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  // Keep the saved order stable when the active account changes.
  const roster = accountRoster(accounts, activeId).sort((a, b) => accounts.findIndex(item => item.id === a.id) - accounts.findIndex(item => item.id === b.id));
  const activeKnown = roster.some(account => account.id === activeId);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
    if (!open) { setConfirmId(null); setManaging(false); setSwitchingId(null); }
  }, [open]);
  useEffect(() => { if (!busy) setSwitchingId(null); }, [busy]);
  return (
    <dialog data-vanta-origin-menu ref={ref} aria-labelledby="account-switch-heading"
      onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] max-w-md overflow-y-auto rounded-[28px] border-0 bg-[var(--surface)] px-6 py-5 text-[var(--foreground)] shadow-none backdrop:bg-black/60 sm:px-7 sm:py-6">
      <div className="mb-5 flex items-center justify-between border-b border-[var(--border-strong)] pb-3">
        <h2 id="account-switch-heading" className="text-lg font-medium">Accounts</h2>
        <button type="button" aria-label="Close account switcher" disabled={busy} onClick={onClose} className="grid h-11 w-11 place-items-center rounded-full"><X size={25} strokeWidth={1.8} /></button>
      </div>
      <div aria-busy={busy} className="space-y-2">
        {roster.map(account => {
          const active = account.id === activeId;
          return (
            <div key={account.id} className="flex min-h-[64px] flex-wrap items-center gap-2 py-1.5">
              <button type="button" aria-current={active ? "true" : undefined} disabled={busy || loading || Boolean(error) || managing || active || !activeKnown || !switchingEnabled || account.requiresSignIn || (switchableIds !== undefined && !switchableIds.includes(account.id))} onClick={() => { setSwitchingId(account.id); onSwitch(account.id); }}
                className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-xl text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--vanta-gold)]">
                <Avatar userId={account.id} name={account.displayName || account.username} src={account.avatarUrl} alt={account.displayName || account.username} size="lg" className="h-12 w-12 border-0 sm:h-14 sm:w-14" wrapperClassName="h-12 w-12 sm:h-14 sm:w-14" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-semibold leading-tight">{account.displayName || account.username}</span>
                  <span className="mt-1 block truncate text-sm text-[var(--text-secondary)]">@{account.username}{busy && switchingId === account.id ? ' · Switching…' : !active && account.requiresSignIn ? ' · Sign in required' : ''}</span>
                </span>
                {busy && switchingId === account.id && <LoaderCircle size={22} className="shrink-0 text-[var(--vanta-gold)] motion-safe:animate-spin" role="status" aria-label="Switching account" />}
                {active && <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--vanta-gold)] text-[#161616]" aria-label="Active account"><Check size={17} strokeWidth={3} aria-hidden="true" /></span>}
              </button>
              {managing && !active && <button type="button" disabled={busy || loading || Boolean(error) || !activeKnown} onClick={() => setConfirmId(account.id)} aria-label={'Remove @' + account.username + ' from this device'} className="min-h-11 px-2 text-xs text-[var(--text-secondary)]">Remove</button>}
              {managing && confirmId === account.id && !active && <div className="basis-full rounded-lg bg-[var(--surface-active)] p-3 text-sm">
                Remove @{account.username} from this device? This does not delete the account.
                <div className="mt-2 flex justify-end gap-3">
                  <button type="button" disabled={busy} onClick={() => setConfirmId(null)} className="min-h-11 px-2">Cancel</button>
                  <button type="button" disabled={busy} onClick={() => { setConfirmId(null); onRemove(account.id); }} className="min-h-11 px-2 font-semibold text-[var(--vanta-gold)]">Remove account</button>
                </div>
              </div>}
            </div>
          );
        })}
      </div>
      {loading && <div role="status" className="flex items-center gap-3 py-4 text-sm text-[var(--text-secondary)]"><LoaderCircle size={20} className="shrink-0 text-[var(--vanta-gold)] motion-safe:animate-spin" aria-hidden="true" />{activeKnown ? 'Refreshing accounts…' : 'Loading your accounts…'}</div>}
      {!loading && !activeKnown && !error && <p role="status" className="py-2 text-sm">Your saved accounts could not be loaded.</p>}
      {!loading && !error && activeKnown && roster.length > 1 && !switchingEnabled && <p className="py-2 text-xs text-[var(--text-secondary)]">Switching requires a supported, updated device and a valid saved session.</p>}
      {error && !loading && <div role="alert" className="py-2 text-sm">{error}{reconnectNeeded ? <div className="mt-2"><p className="text-xs text-[var(--text-secondary)]">This resets the saved list on this device. Other accounts will need to be added again. It does not delete any account.</p><button type="button" disabled={busy} onClick={onReconnect} className="min-h-11 font-semibold text-[var(--vanta-gold)]">Reconnect account list</button></div> : onRetry && <button type="button" disabled={busy} onClick={onRetry} className="ml-2 min-h-11 font-semibold text-[var(--vanta-gold)]">Retry</button>}</div>}
      <button type="button" disabled={busy || loading || Boolean(error) || !canAddDeviceAccount(accounts, activeId)} onClick={onAdd} className="mt-6 flex min-h-14 w-full items-center justify-center rounded-full bg-[var(--surface-active)] px-4 text-center text-base font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--vanta-gold)] disabled:opacity-50">
        Add an account
      </button>
      {activeKnown && roster.length > 1 && !error && <button type="button" disabled={busy || loading} aria-pressed={managing} onClick={() => { setManaging(value => !value); setConfirmId(null); }} className="mx-auto mt-1 block min-h-11 px-3 text-xs text-[var(--text-secondary)]">{managing ? 'Done' : 'Manage accounts'}</button>}
      {roster.length >= MAX_DEVICE_ACCOUNTS && <p className="text-xs text-[var(--text-secondary)]">Remove an account to add another. Maximum {MAX_DEVICE_ACCOUNTS} accounts.</p>}
    </dialog>
  );
}
