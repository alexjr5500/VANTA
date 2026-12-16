'use client';

import DeleteConfirmDialog from '@/components/ui/DeleteConfirmDialog';

/* ═══════════════════════════════════════════════════════════════
   Account Settings — new focused page
   Profile identity, sign-in info and account lifecycle.
   ═══════════════════════════════════════════════════════════════ */

import { useState } from 'react';
import {
  BadgeCheck,
  CreditCard,
  Download,
  UserMinus,
  KeyRound,
  LogOut,
  ShieldCheck,
  Trash2,
  User,
} from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { useAuth } from '@/context/AuthContext';
import { apiDelete } from '@/lib/apiClient';
import { useToast } from '@/components/ui/Toast';
import { SettingsGroup, SettingsLink } from '@/components/settings/SettingsUI';

export default function AccountSettingsPage() {
  const { token, logout } = useAuth();
  const toast = useToast();

  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);



  const handleLogout = () => {
    if (window.confirm('Log out of VANTA?')) logout();
  };

  const handleDelete = () => {
    if (token) setDeleteConfirmOpen(true);
  };

  const confirmDelete = async () => {
    if (!token || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await apiDelete('/api/settings/account', token);
      setDeleteConfirmOpen(false);
      logout();
    } catch (err) {
      toast.error('Could not delete account', (err as Error)?.message);
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <>
    <div className="space-y-2 pb-24">
      <PageHeader
        sticky
        bleed
        title="Your account"
        back="/settings"
      />

      <div className="space-y-3">
          <SettingsGroup>
            <SettingsLink href="/settings/account/information" icon={User} title="Account information" />
            <SettingsLink href="/settings/security" icon={KeyRound} title="Change your password" />
            <SettingsLink href="/settings/account/archive" icon={Download} title="Download an archive of your data" />
            <SettingsLink href="/settings/account/deactivate" icon={UserMinus} title="Deactivate your account" />
          </SettingsGroup>

          {/* ── Payments ── */}
          <SettingsGroup icon={CreditCard} title="Payments">
            <SettingsLink
              href="/settings/payments"
              icon={CreditCard}
              title="Payments"
              description="Coins, subscriptions and balance"
            />
          </SettingsGroup>

          {/* ── Verification ── */}
          <SettingsGroup icon={ShieldCheck} title="Verification">
            <SettingsLink
              href="/verification/badge"
              icon={BadgeCheck}
              title="Verified Badge"
              description="Get Blue or Gold verified"
            />
          </SettingsGroup>

          {/* ── Session controls ── */}
          <div className="pt-2">
            <button
              type="button"
              onClick={handleLogout}
              className="flex min-h-14 w-full items-center gap-3.5 px-2 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)]"
            >
              <LogOut size={21} aria-hidden="true" />
              Log out
            </button>
            <button
              type="button"
              onClick={handleDelete}
              className="flex min-h-14 w-full items-center gap-3.5 px-2 text-sm font-medium text-red-500 transition-colors hover:bg-red-500/[0.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)]"
            >
              <Trash2 size={21} aria-hidden="true" />
              Delete account
            </button>
          </div>
        </div>
    </div>
      {deleteConfirmOpen && <DeleteConfirmDialog title="Delete your VANTA account?" description="Your profile and account data will be permanently removed. This action cannot be undone." confirmLabel="Delete account" busy={deleteBusy} onCancel={() => { if (!deleteBusy) setDeleteConfirmOpen(false); }} onConfirm={() => void confirmDelete()} />}
    </>
  );
}