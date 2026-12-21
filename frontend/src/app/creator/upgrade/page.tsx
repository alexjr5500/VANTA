'use client';

import { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Check, ChevronRight, RefreshCw } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import PageHeader from '@/components/ui/PageHeader';
import VerificationBadge from '@/components/ui/VerificationBadge';
import { VerificationSummary } from '@/components/verification/VerificationCenter';
import { getBadgePurchasePlans, getVerificationStatus, type BadgePurchasePlan, type VerificationStatus } from '@/lib/verificationApi';
import { activeBadgeType } from '@/lib/verificationDisplay';

const PurchaseModal = dynamic(() => import('@/components/verification/VerificationPurchaseModal'), { ssr: false });
const panel = 'rounded-xl border border-white/10 bg-[var(--surface)] p-4';
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-theme-accent-bright px-4 py-2 text-sm font-semibold text-black disabled:opacity-50';

function UpgradeSession({ token }: { token: string }) {
  const [status, setStatus] = useState<VerificationStatus | null>(null);
  const [plans, setPlans] = useState<BadgePurchasePlan[]>([]);
  const [selected, setSelected] = useState<BadgePurchasePlan | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [generation, setGeneration] = useState(0);
  const refresh = useCallback(() => setGeneration(v => v + 1), []);
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    Promise.all([getVerificationStatus(token), getBadgePurchasePlans(token)]).then(([current, catalog]) => {
      if (!active) return;
      setStatus(current);
      setPlans(Array.isArray(catalog) ? catalog.filter(p => p.badgeType === 'GOLD' && Number.isFinite(p.priceUSD) && p.priceUSD > 0).sort((a,b) => a.sortOrder-b.sortOrder) : []);
    }).catch(() => { if (active) setError('Could not refresh creator membership. Try again.'); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, generation]);
  const tier = activeBadgeType(status);
  const canPurchase = status && !loading && !error && !status.canAccessCreatorStudio && tier !== 'GOLD' && status.badgeStatus !== 'SUSPENDED';
  return <div className="space-y-4" aria-busy={loading}>
    <section className={panel}>
      <div className="flex items-center gap-3"><VerificationBadge type="GOLD" size="lg"/><div><h2 className="vc-page-heading text-console-text">Creator membership</h2><p className="text-sm text-console-text-2">Gold verification and eligible creator tools.</p></div></div>
      <ul className="mt-4 space-y-2 text-sm text-white/80">{['Official Gold verification badge','Creator Studio and advanced analytics','Creator monetization tools, subject to eligibility'].map(benefit => <li key={benefit} className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-theme-accent-bright"/>{benefit}</li>)}</ul>
    </section>
    {error && <section className={panel} role="alert"><p className="text-sm text-red-300">{error}</p><button type="button" onClick={refresh} className={button + ' mt-3'}><RefreshCw size={15}/>Try again</button></section>}
    {loading && !status && <div className="skeleton h-40 rounded-xl" aria-label="Loading membership"/>}
    {status && <VerificationSummary status={status}/>}
    {status?.canAccessCreatorStudio && !error && <Link href="/creator" className={button + ' w-full'}>Open Creator Studio <ChevronRight size={16}/></Link>}
    {status && !status.canAccessCreatorStudio && tier === 'GOLD' && <section className={panel}><p className="text-sm text-white/75">Your Gold badge is active, but Creator Studio access is not currently available. Check your membership details before buying again.</p><Link href="/verification/badge" className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-theme-accent-bright">View verification details <ChevronRight size={16}/></Link></section>}
    {status?.badgeStatus === 'SUSPENDED' && <p className="text-sm text-white/70">Badge purchases are unavailable while your badge is suspended.</p>}
    {status && !status.canAccessCreatorStudio && tier !== 'GOLD' && status.badgeStatus !== 'SUSPENDED' && <section className={panel}>
      <h2 className="font-semibold">Gold verification plans</h2><p className="mt-1 text-sm text-console-text-2">Prices and durations are from the verified badge checkout catalog.</p>
      <div className="mt-3 divide-y divide-white/10">{plans.map(plan => <div key={plan.id} className="flex items-center justify-between gap-3 py-3"><div className="min-w-0"><p className="font-medium">{plan.durationLabel}</p><p className="text-xs text-console-text-2">{plan.description}</p></div><div className="shrink-0 text-right"><p className="font-semibold">USD {plan.priceUSD.toFixed(2)}</p><button type="button" disabled={!canPurchase} onClick={() => setSelected(plan)} className={button+' mt-2'}>{tier === 'BLUE' ? 'Upgrade' : 'Select'}</button></div></div>)}</div>
      {!loading && !plans.length && <p className="py-3 text-sm text-console-text-2">No Gold plans are currently available.</p>}
    </section>}
    <Link href="/verification/badge" className="flex min-h-11 items-center justify-between rounded-xl border border-white/10 px-4 text-sm font-medium">View all verification plans <ChevronRight size={16}/></Link>
    {selected && <PurchaseModal open plan={selected} onClose={() => setSelected(null)} onSuccess={() => { setSelected(null); refresh(); }}/>}
  </div>;
}

export default function CreatorUpgradePage() {
  const { token, user, isLoading } = useAuth();
  return <main className="min-h-full bg-[var(--background)] pb-20"><div className="mx-auto w-full max-w-2xl px-4"><PageHeader title="Creator membership" back="/verification"/>
    {isLoading ? <div className="skeleton h-40 rounded-xl"/> : token ? <UpgradeSession key={user?.id || token} token={token}/> : <section className={panel}><p>Sign in to manage your creator membership.</p><Link href="/login" className={button+' mt-3'}>Sign in</Link></section>}
  </div></main>;
}
