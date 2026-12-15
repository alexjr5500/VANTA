'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { accountRoster, canAddDeviceAccount, MAX_DEVICE_ACCOUNTS } from '@/lib/accountSwitching';
import type { DeviceAccount } from '@/lib/accountSwitching';

type Props = {
  open: boolean;
  accounts: readonly DeviceAccount[];
  activeId: string;
  busy: boolean;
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
export default function AccountSwitcher({ open, accounts, activeId, busy, switchingEnabled = false, switchableIds, error, onClose, onSwitch, onAdd, onRemove }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const roster = accountRoster(accounts, activeId);
  const activeKnown = roster.some(account => account.id === activeId);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
    if (!open) setConfirmId(null);
  }, [open]);
  return (
    <dialog ref={ref} aria-labelledby="account-switch-heading"
      onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-4 text-[var(--foreground)] backdrop:bg-black/50">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="account-switch-heading" className="text-lg font-semibold">Switch account</h2>
        <button type="button" aria-label="Close account switcher" disabled={busy} onClick={onClose} className="grid h-11 w-11 place-items-center rounded-full"><X size={21} /></button>
      </div>
      <div aria-busy={busy} className="divide-y divide-[var(--border-strong)]">
        {roster.map(account => {
          const active = account.id === activeId;
          return (
            <div key={account.id} className="flex min-h-16 flex-wrap items-center gap-2 py-2">
              <button type="button" disabled={busy || active || !activeKnown || !switchingEnabled || account.requiresSignIn || (switchableIds !== undefined && !switchableIds.includes(account.id))} onClick={() => onSwitch(account.id)}
                className="flex min-h-12 min-w-0 flex-1 items-center gap-3 text-left">
                <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--surface-active)] font-semibold">{(account.displayName || account.username).slice(0, 1).toUpperCase()}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{account.displayName || account.username}</span>
                  <span className="block truncate text-xs text-[var(--text-secondary)]">@{account.username}{active ? ' · Active' : account.requiresSignIn ? ' · Sign in required' : ''}</span>
                </span>
                {active && <Check size={20} className="shrink-0 text-[var(--vanta-gold)]" aria-hidden="true" />}
              </button>
              {!active && <button type="button" disabled={busy || !activeKnown} onClick={() => setConfirmId(account.id)} aria-label={'Remove @' + account.username + ' from this device'} className="min-h-11 px-2 text-xs text-[var(--text-secondary)]">Remove</button>}
              {confirmId === account.id && !active && <div className="basis-full rounded-lg bg-[var(--surface-active)] p-3 text-sm">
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
      {!activeKnown && <p role="status" className="py-2 text-sm">Account information unavailable.</p>}
      {!switchingEnabled && <p className="py-2 text-xs text-[var(--text-secondary)]">Switching requires a supported, updated device and a valid saved session.</p>}
      {error && <p role="alert" className="py-2 text-sm">{error}</p>}
      <button type="button" disabled={busy || !canAddDeviceAccount(accounts, activeId)} onClick={onAdd} className="mt-2 flex min-h-12 w-full items-center gap-3 rounded-xl px-2 text-left disabled:opacity-50">
        <Plus size={22} aria-hidden="true" /> Add another account
      </button>
      {roster.length >= MAX_DEVICE_ACCOUNTS && <p className="text-xs text-[var(--text-secondary)]">Remove an account to add another. Maximum {MAX_DEVICE_ACCOUNTS} accounts.</p>}
    </dialog>
  );
}
