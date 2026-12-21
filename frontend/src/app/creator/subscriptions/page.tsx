"use client";

import { useCallback, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import Link from 'next/link';
import { Crown, AlertCircle, RefreshCw, ChevronRight } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { getVerificationStatus, getSubscriptionPlans, type VerificationStatus, type SubscriptionPlan } from '@/lib/verificationApi';
import { VerificationSummary } from '@/components/verification/VerificationCenter';

// ============================================================================
// CREATOR SUBSCRIPTIONS — the creator's real membership/plan status sourced
// from the existing verification subscription backend.
// ============================================================================


export default function SubscriptionsPage() {
  const { token } = useAuth();
  const [status, setStatus] = useState<VerificationStatus | null>(null);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [statusData, plansData] = await Promise.all([
        getVerificationStatus(token),
        getSubscriptionPlans(token).catch(() => []),
      ]);
      setStatus(statusData);
      setPlans(Array.isArray(plansData) ? plansData : []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load subscription status.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { void fetchData(); }, [fetchData]);

  if (loading) {
    return (
      <div className="w-full space-y-3">
        <div className="skeleton h-40 rounded-3xl" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{[1, 2].map((i) => <div key={i} className="skeleton h-36 rounded-2xl" />)}</div>
      </div>
    );
  }

  if (error || !status) {
    return (
      <div className="flex w-full flex-col items-center py-14 text-center">
        <div className="mb-4 grid h-14 w-14 place-items-center rounded-2xl border border-red-500/20 bg-red-500/10">
          <AlertCircle size={22} className="text-red-400" />
        </div>
        <h2 className="text-base font-semibold text-white/80">Couldn&apos;t load subscriptions</h2>
        <p className="mt-1 mb-5 max-w-sm text-sm text-console-text-2">{error || 'Subscription status is unavailable.'}</p>
        <button onClick={() => void fetchData()} className="vc-button"><RefreshCw size={14} className="mr-1.5 inline" /> Try again</button>
      </div>
    );
  }

  const active = status?.membershipStatus === 'ACTIVE';
return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="vc-page w-full pb-8">
      <p className="text-sm leading-6 text-console-text-3">These are your own VANTA verification and membership plans, not payments from subscribers to your content. New fan subscriptions through the legacy monetization endpoint are under maintenance.</p>
      <VerificationSummary status={status}/>
      <Link href="/verification/badge" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-white/10 px-4 text-sm font-medium text-white">Manage verification <ChevronRight size={15}/></Link>

      {/* Available verification plans */}
      {plans.length > 0 && (
        <section>
          <h3 className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-console-text-3">Available subscription plans</h3>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {plans.map((plan) => (
              <div key={plan.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-console-border py-4">
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-white">{plan.name}</p>
                  <p className="mt-0.5 text-[11px] text-console-text-2">{plan.durationMonths} month{plan.durationMonths === 1 ? '' : 's'} · {plan.badgeType} badge</p>
                </div>
                <Link href="/verification/badge" className="shrink-0 rounded-md bg-[var(--active)] px-3.5 py-2 text-xs font-semibold text-black hover:opacity-90">
                  View
                </Link>
              </div>
            ))}
          </div>
        </section>
      )}

      {!active && plans.length === 0 && (
        <section className="vc-panel p-5 text-center">
          <Crown size={26} className="mx-auto mb-3 text-white/15" />
          <p className="text-sm text-white/50">No subscriptions yet</p>
          <p className="mx-auto mt-1 max-w-xs text-xs text-console-text-3">Your own VANTA memberships and badge plans will be listed here.</p>
          <Link href="/verification/badge" className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-[var(--active)] px-4 py-2 text-xs font-semibold text-black hover:opacity-90">
            Explore plans <ChevronRight size={13} />
          </Link>
        </section>
      )}
    </motion.div>
  );
}