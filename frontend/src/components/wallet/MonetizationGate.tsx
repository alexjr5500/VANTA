'use client';
import type { ReactNode } from 'react';
import { useMonetizationAdmission, admissionMessage } from '@/lib/monetizationAdmission';
import { useWalletDialog } from './useWalletDialog';

export default function MonetizationGate({ open, token, onClose, children }: { open: boolean; token: string | null | undefined; onClose: () => void; children: ReactNode }) {
  const status = useMonetizationAdmission(token, open);
  const blocked = open && status !== 'allowed';
  const dialog = useWalletDialog<HTMLDivElement>(blocked, onClose);
  if (!open) return null;
  if (!blocked) return <>{children}</>;
  return <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/70 p-4"><div ref={dialog} role="dialog" aria-modal="true" aria-label="Monetization availability" tabIndex={-1} className="w-full max-w-sm rounded-2xl border border-[var(--border)] bg-[var(--background-secondary)] p-5 text-[var(--text-primary)]"><h2 className="text-lg font-semibold">Monetization</h2><p role="status" className="mt-3 text-sm text-[var(--text-secondary)]">{admissionMessage(status)}</p><button type="button" onClick={onClose} className="mt-5 min-h-11 w-full rounded-xl bg-[var(--surface)] text-sm font-semibold">Close</button></div></div>;
}
