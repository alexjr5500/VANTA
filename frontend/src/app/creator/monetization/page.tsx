'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { apiGet } from '@/lib/apiClient';
import { getVerificationStatus } from '@/lib/verificationApi';
import { admissionStatus } from '@/lib/monetizationAdmission';
import { creatorAdmissionSummary, creatorMonetizationMetrics, displayMonetizationValue } from '@/lib/creatorMonetization';

type Snapshot = {
  token: string;
  revision: number;
  wallet: unknown;
  creator: unknown;
  capabilities: unknown;
  verification: Awaited<ReturnType<typeof getVerificationStatus>> | null;
};

export default function MonetizationPage() {
  const { token, isLoading } = useAuth();
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);

  useEffect(() => {
    if (!token || isLoading) return;
    let active = true;
    void Promise.allSettled([
      apiGet<unknown>('/api/wallets/balance', token, { skipCache: true }),
      apiGet<unknown>('/api/creator/stats', token, { skipCache: true }),
      apiGet<unknown>('/api/wallets/shop-capabilities', token, { skipCache: true }),
      getVerificationStatus(token),
    ] as const).then(([wallet, creator, capabilities, verification]) => {
      if (!active) return;
      setSnapshot({
        token, revision,
        wallet: wallet.status === 'fulfilled' ? wallet.value : null,
        creator: creator.status === 'fulfilled' ? creator.value : null,
        capabilities: capabilities.status === 'fulfilled' ? capabilities.value : null,
        verification: verification.status === 'fulfilled' ? verification.value : null,
      });
    });
    return () => { active = false; };
  }, [token, revision, isLoading]);

  // Do not display a previous session's financial data, including during refresh.
  const current = snapshot && snapshot.token === token && snapshot.revision === revision ? snapshot : null;
  const loading = isLoading || Boolean(token && !current);
  const metrics = creatorMonetizationMetrics(current?.wallet, current?.creator);
  const admission = loading ? 'checking' : admissionStatus(current?.capabilities);
  const availability = creatorAdmissionSummary(admission, metrics.frozen);
  const verification = current?.verification;
  const membership = verification?.hasGoldBadge === true ? 'Gold verified'
    : verification?.hasBlueBadge === true ? 'Blue verified'
    : verification?.hasGoldBadge === false && verification?.hasBlueBadge === false ? 'Not verified' : 'Unavailable';

  if (!token && !isLoading) return <p className="text-sm text-console-text-3">Sign in to view your monetization information.</p>;

  const channels = [
    { name: 'Gifts', detail: 'Gift activity from posts, Reels and live streams. New gifts depend on the existing wallet and admission checks.', href: '/gift-store', action: 'Gift catalog' },
    { name: 'Creator earnings', detail: 'Review credited earnings, transaction history and received gifts. Payouts are managed in Balance.', href: '/creator/earnings', action: 'View earnings' },
    { name: 'VANTA Coins', detail: 'Review coin balances, purchases, transfers and transaction recovery.', href: '/balance', action: 'Open balance' },
    { name: 'Follower rewards', detail: 'Manage funded follower campaigns and existing claims. Rewards spend coins rather than create cash income.', href: '/creator/rewards', action: 'Manage rewards' },
    { name: 'Verification plans', detail: 'Manage your own VANTA membership. This is separate from subscriptions sold to your audience.', href: '/creator/subscriptions', action: 'View membership' },
    { name: 'Amplifier', detail: 'Share published content and review organic reach. Paid promotion is not offered on this page.', href: '/creator/amplifier', action: 'Open Amplifier' },
  ];

  const money = (value: number | null) => loading ? '—' : displayMonetizationValue(value, 'usd');
  const count = (value: number | null) => loading ? '—' : displayMonetizationValue(value, 'count');

  return (
    <div className="vc-page w-full min-w-0 pb-10" aria-busy={loading}>
      <section className="vc-panel p-5" aria-label="Monetization availability">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div role="status">
            <h2 className="text-base font-semibold text-console-text">{availability.title}</h2>
            <p className="mt-1 max-w-xl text-sm leading-6 text-console-text-3">{availability.detail}</p>
          </div>
          <button type="button" disabled={loading} onClick={() => setRevision(value => value + 1)} className="vc-button inline-flex min-h-10 items-center gap-2 disabled:opacity-50">
            <RefreshCw size={14} aria-hidden /> Refresh
          </button>
        </div>
      </section>

      <section className="vc-panel p-5" aria-label="Wallet and earnings summary">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-console-text-3">Recorded earnings balance</p>
            <p className="mt-2 text-3xl font-semibold tabular-nums text-console-text">{money(metrics.recordedEarnings)}</p>
            <p className="mt-2 max-w-md text-xs leading-5 text-console-text-3">This ledger balance is not a guarantee that a payout is eligible or available.</p>
          </div>
          <Link href="/balance" className="vc-button inline-flex min-h-10 items-center gap-2">Balance &amp; withdrawals <ArrowUpRight size={14} aria-hidden /></Link>
        </div>
        <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
          {[
            ['Lifetime earnings', money(metrics.lifetimeEarnings)],
            ['Total coins', count(metrics.totalCoins)],
            ['Spendable coins', count(metrics.availableCoins)],
            ['Gift units received', count(metrics.giftsReceived)],
          ].map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-console-text-3">{label}</dt>
              <dd className="mt-1 break-words text-lg font-semibold tabular-nums text-console-text">{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="tools-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="tools-heading" className="text-base font-semibold text-console-text">Monetization tools</h2>
          <Link href="/creator/verification" className="text-xs font-medium text-console-gold">Verification: {loading ? 'Checking' : membership}</Link>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-x-7 gap-y-5 sm:grid-cols-2">
          {channels.map(channel => (
            <div key={channel.name} className="vc-panel flex min-w-0 flex-col p-4">
              <h3 className="text-sm font-semibold text-console-text">{channel.name}</h3>
              <p className="mt-1 flex-1 text-xs leading-5 text-console-text-3">{channel.detail}</p>
              <Link href={channel.href} className="mt-3 inline-flex min-h-9 items-center gap-1 text-xs font-semibold text-console-gold">{channel.action} <ArrowUpRight size={13} aria-hidden /></Link>
            </div>
          ))}
        </div>
      </section>
      <p className="text-xs leading-5 text-console-text-3">New fan subscriptions and premium purchases through the legacy monetization endpoint are under maintenance. Existing membership management is unaffected.</p>
    </div>
  );
}
