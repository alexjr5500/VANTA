'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Ban, Loader2, RefreshCw } from 'lucide-react';
import { timeAgoShort } from '@/lib/appealUi';
import {
  clearAppealContext,
  getAccountAppealOverview,
  readAppealContext,
  type AppealOverview,
} from '@/lib/appealApi';
import type { AppealRecord } from '@/lib/adminApi';
import { AbuseNote, AccountNoticeShell, CenteredSpinner, InlineStatus, NoticeRows } from '../AccountNotice';
import { AppealSection } from '../AppealSection';

function BannedContent() {
  // The banned screen intentionally runs WITHOUT an app session. The only
  // credential available is the short-lived appeal token issued at login
  // (kept in session storage so a reload keeps the screen usable).
  const [appealToken] = useState<string | null>(() => readAppealContext().appealToken);
  const [storedUsername] = useState<string | null>(() => readAppealContext().username);
  const [overview, setOverview] = useState<AppealOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState('');
  const checking = useRef(false);

  const load = useCallback(async (background = false) => {
    if (checking.current) return;
    if (!appealToken) {
      setInvalid(true);
      setLoading(false);
      return;
    }
    checking.current = true;
    if (!background) setLoading(true);
    setError('');
    try {
      const result = await getAccountAppealOverview(appealToken);
      if (result.account.status !== 'BANNED') { clearAppealContext(); setInvalid(true); return; }
      setOverview(result);
    } catch (caught: any) {
      const code = caught?.data?.code;
      if (code === 'APPEAL_TOKEN_INVALID' || caught?.statusCode === 401 || caught?.statusCode === 403) {
        clearAppealContext();
        setInvalid(true);
      } else {
        setError('Could not check your appeal status. Please try again.');
      }
    } finally {
      checking.current = false;
      setLoading(false);
    }
  }, [appealToken]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!appealToken || invalid) return;
    const check = () => { if (!document.hidden) void load(true); };
    const timer = window.setInterval(check, 30000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', check); document.removeEventListener('visibilitychange', check); };
  }, [appealToken, invalid, load]);

  const onSubmitted = (appeal: AppealRecord) => {
    setOverview((prev) => (prev ? { ...prev, appeal } : prev));
  };

  const handleStartOver = () => {
    clearAppealContext();
    window.location.href = '/login';
  };

  if (loading) {
    return (
      <AccountNoticeShell
        eyebrow="VANTA · Account notice"
        icon={<Ban size={26} />}
        title="Checking account status"
        description="Checking your account status…"
      >
        <CenteredSpinner label="Loading your notice…" />
      </AccountNoticeShell>
    );
  }

  if (invalid || (!overview && !appealToken)) {
    return (
      <AccountNoticeShell
        eyebrow="VANTA · Account notice"
        icon={<Ban size={26} />}
        title="Sign in to check your account"
        description="Your appeal session has ended. Your account may have been restored, or your appeal session may have expired."
      >
        <InlineStatus tone="info">
          To appeal a ban, sign in with the banned account on the login page — a fresh appeal
          session is created automatically when your credentials are verified.
        </InlineStatus>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleStartOver}
            className="inline-flex items-center gap-2 rounded-2xl bg-theme-accent-classic px-5 py-3 text-sm font-bold text-black transition-opacity hover:opacity-90"
          >
            Back to sign in
          </button>
        </div>
      </AccountNoticeShell>
    );
  }

  const account = overview?.account;

  return (
    <>
      <AccountNoticeShell
        eyebrow="VANTA · Account notice"
        icon={<Ban size={26} />}
        title="Account Banned"
        description="This account has been banned from VANTA. You cannot sign in to the normal application while this ban is active. If you believe this decision was made in error, you may submit an appeal for review."
      >
        {error ? <InlineStatus tone="danger">{error}</InlineStatus> : null}
        <NoticeRows
          rows={[
            { label: 'Account', value: <strong className="text-white">@{account?.username || storedUsername || '—'}</strong> },
            account?.bannedReason ? { label: 'Reason', value: account.bannedReason } : null,
            account?.bannedAt ? { label: 'Banned', value: timeAgoShort(account.bannedAt) } : null,
          ]}
        />
      </AccountNoticeShell>

      {appealToken && overview && !invalid ? (
        <div className="mx-auto w-full max-w-xl px-5">
          <AppealSection
            credential={appealToken}
            latestAppeal={overview.appeal && (['PENDING', 'UNDER_REVIEW'].includes(overview.appeal.status) || (overview.appeal.accountStatus === 'BANNED' && (!account?.bannedAt || Date.parse(overview.appeal.createdAt) >= Date.parse(account.bannedAt)))) ? overview.appeal : null}
            sectionLabel="Banned account appeal"
            onSubmitted={onSubmitted}
          />
        </div>
      ) : null}

      <div className="mx-auto w-full max-w-xl px-5">
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" onClick={handleStartOver} className="rounded-lg border border-white/15 px-4 py-2.5 text-sm font-medium text-white">Back to sign in</button>
          <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 px-3 py-2.5 text-sm font-medium text-white/80 disabled:opacity-50"><RefreshCw size={15} aria-hidden /> Check status</button>
        </div>
        <AbuseNote />
      </div>
    </>
  );
}

export default function BannedAccountPage() {
  return (
    <Suspense fallback={<main className="grid min-h-dvh place-items-center"><Loader2 className="animate-spin text-white/40" aria-label="Loading" /></main>}>
      <BannedContent />
    </Suspense>
  );
}
