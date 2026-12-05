'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Loader2, LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { timeAgoShort } from '@/lib/appealUi';
import { getAccountAppealOverview, type AppealOverview } from '@/lib/appealApi';
import type { AppealRecord } from '@/lib/adminApi';
import { AbuseNote, AccountNoticeShell, CenteredSpinner, NoticeRows } from '../AccountNotice';
import { AppealSection } from '../AppealSection';

function SuspendedContent() {
  const router = useRouter();
  const { token, refreshToken, user, isLoading: authLoading, logout, revalidateAccount } = useAuth();
  const [overview, setOverview] = useState<AppealOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const checking = useRef(false);
  const [restored, setRestored] = useState(false);

  const load = useCallback(async (background = false) => {
    if (!token || checking.current) return;
    checking.current = true;
    if (!background) setLoading(true);
    setError('');
    try {
      const result = await getAccountAppealOverview(token);
      setOverview(result);
      if (result.account.status !== 'SUSPENDED') {
        const current = await revalidateAccount();
        if (current?.status === 'ACTIVE') { setRestored(true); router.replace('/reels'); }
        else if (current?.status === 'DEACTIVATED' || current?.status === 'SCHEDULED_FOR_DELETION') router.replace('/account/deactivated');
        else if (current?.status === 'BANNED' || current?.status === 'LOCKED') await logout();
        else setError('Account status changed. Check again or sign in again.');
      }
    } catch (caught: any) {
      setError(caught?.message || 'Could not load your account notice.');
    } finally {
      checking.current = false;
      setLoading(false);
    }
  }, [token, revalidateAccount, router, logout]);

  useEffect(() => {
    if (authLoading) return;
    if (!token && !refreshToken) {
      router.replace('/login');
      return;
    }
    if (token) void load();
    else setLoading(false);
  }, [authLoading, token, refreshToken, router, load]);

  useEffect(() => {
    if (!token || authLoading || restored) return;
    const check = () => { if (!document.hidden) void load(true); };
    const timer = window.setInterval(check, 30000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', check); document.removeEventListener('visibilitychange', check); };
  }, [token, authLoading, restored, load]);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await logout();
    } finally {
      setSigningOut(false);
    }
  };

  const account = overview?.account;
  const untilLabel = account?.suspendedUntil
    ? new Date(account.suspendedUntil).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
    : null;

  const onSubmitted = (appeal: AppealRecord) => {
    setOverview((prev) => (prev ? { ...prev, appeal } : prev));
  };

  return (
    <main className="min-h-dvh bg-[var(--background)] text-[var(--text-primary)] pb-[env(safe-area-inset-bottom)]">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-[var(--border)] bg-[var(--background)] px-4 py-3 pt-[max(12px,env(safe-area-inset-top))]">
        {user?.status === 'SUSPENDED' && user.ageEligibility === 'adult' && <button type="button" aria-label="Back to VANTA" onClick={() => router.replace('/reels')} className="grid h-10 w-10 place-items-center"><ArrowLeft size={20} /></button>}
        <span className="text-base font-semibold">Account appeal</span>
      </header>
      <AccountNoticeShell
        eyebrow="VANTA · Account notice"
        icon={<ShieldAlert size={26} />}
        title={restored ? 'Account restored' : loading ? 'Checking account status' : account && account.status !== 'SUSPENDED' ? 'Account status changed' : 'Account Suspended'}
        description={restored ? 'Your account is active. Returning to VANTA…' : account && account.status !== 'SUSPENDED' ? 'Verify your current account status before continuing.' : 'You can browse VANTA while suspended, but cannot participate or change your account. If you believe the decision is incorrect, you can appeal.'}
      >
        {loading ? (
          <CenteredSpinner label="Loading your notice…" />
        ) : error ? (
          <div className="mt-6 rounded-2xl border border-red-500/25 bg-red-500/10 p-4 text-sm text-red-200" role="alert">
            <p>{error}</p>
            <button type="button" onClick={() => void load()} className="mt-2 inline-flex items-center gap-1.5 font-semibold underline">
              <RefreshCw size={13} aria-hidden /> Try again
            </button>
          </div>
        ) : restored || (account && account.status !== 'SUSPENDED') ? (
          <CenteredSpinner label="Checking your current access…" />
        ) : (
          <NoticeRows
            rows={[
              { label: 'Account', value: <strong className="text-[var(--text-primary)]">@{account?.username || user?.username || '—'}</strong> },
              account?.suspendedReason ? { label: 'Reason', value: account.suspendedReason } : null,
              account?.suspendedAt ? { label: 'Suspended', value: timeAgoShort(account.suspendedAt) } : null,
              {
                label: 'Duration',
                value: untilLabel ? `Until ${untilLabel}` : 'In effect until reviewed or lifted',
              },
            ]}
          />
        )}
      </AccountNoticeShell>

      {token && overview && overview.account.status === 'SUSPENDED' && !restored ? (
        <div className="mx-auto w-full max-w-xl px-5">
          <AppealSection
            credential={token}
            latestAppeal={overview.appeal && (['PENDING', 'UNDER_REVIEW'].includes(overview.appeal.status) || (overview.appeal.accountStatus === 'SUSPENDED' && (!account?.suspendedAt || Date.parse(overview.appeal.createdAt) >= Date.parse(account.suspendedAt)))) ? overview.appeal : null}
            sectionLabel="Suspended account appeal"
            onSubmitted={onSubmitted}
          />
        </div>
      ) : null}

      <div className="mx-auto w-full max-w-xl px-5">
        <button
          type="button"
          onClick={() => void handleSignOut()}
          disabled={signingOut}
          className="mt-3 inline-flex items-center gap-2 rounded-2xl border border-[var(--border)] px-5 py-2.5 text-sm font-semibold text-[var(--text-primary)] transition-colors hover:bg-white/5 disabled:opacity-50"
        >
          {signingOut ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <LogOut size={15} aria-hidden />}
          Sign out
        </button>
        <button type="button" onClick={() => void load()} disabled={loading} className="ml-3 mt-3 inline-flex items-center gap-2 px-3 py-2.5 text-sm font-medium text-[var(--text-primary)] disabled:opacity-50"><RefreshCw size={15} aria-hidden /> Check status</button>
        {user?.status === 'SUSPENDED' && user.ageEligibility === 'adult' && (
          <button type="button" onClick={() => router.push('/reels')} className="mt-3 block text-sm font-semibold underline">
            Continue browsing in read-only mode
          </button>
        )}
        <AbuseNote />
      </div>
    </main>
  );
}

export default function SuspendedAccountPage() {
  return (
    <Suspense fallback={<main className="grid min-h-dvh place-items-center"><Loader2 className="animate-spin text-white/40" aria-label="Loading" /></main>}>
      <SuspendedContent />
    </Suspense>
  );
}
