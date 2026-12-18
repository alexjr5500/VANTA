'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { AlertCircle, Check, ChevronRight, RefreshCw, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import VerificationBadge from '@/components/ui/VerificationBadge';
import { activeBadgeType, membershipLabel, canSelectBadgePlan, verificationWords as words, verificationHistoryLabel as historyLabel } from '@/lib/verificationDisplay';
import {
  getVerificationStatus, getBadgePurchasePlans, getVerificationPurchases, getVerificationHistory, submitVerificationRequest,
  type BadgePurchasePlan, type VerificationStatus, type VerificationPurchaseRecord, type VerificationHistory,
} from '@/lib/verificationApi';

const PurchaseModal = dynamic(() => import('./VerificationPurchaseModal'), { ssr: false });
const date = (value?: string | null) => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : null;
};
const label = (type: 'BLUE' | 'GOLD') => type === 'BLUE' ? 'Blue Verified' : 'Gold Verified';
const panel = 'rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4';
const action = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-theme-accent-bright';

export function VerificationSummary({ status }: { status: VerificationStatus }) {
  const activeType = activeBadgeType(status);
  const member = status.membershipStatus === 'ACTIVE';
  const expiry = date(status.verificationExpiryDate);
  const membershipEnd = date(status.subscriptionEndDate);
  const rows = [
    ['Badge validity', activeType ? expiry || 'No scheduled expiry' : date(status.lastBadgeExpiryDate) ? 'Previous expiry: ' + date(status.lastBadgeExpiryDate) : 'No active badge'],
    ['Creator Studio', status.canAccessCreatorStudio ? 'Available' : 'Not available'],
    ['Creator subscription', membershipLabel(status)],
    ...(status.membershipPlan ? [['Subscription plan', status.membershipPlan]] : []),
    ...(membershipEnd ? [['Membership ends', membershipEnd]] : []),
    ...(member ? [['Auto-renewal', status.autoRenew ? 'On' : 'Off']] : []),
    ...(member && status.autoRenew && date(status.renewalDate) ? [['Next renewal', date(status.renewalDate)!]] : []),
  ];
  return <section className={panel} aria-label="Current verification">
    <div className="flex items-center gap-3">
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-white/5">
        {activeType ? <VerificationBadge type={activeType} size="lg" /> : <ShieldCheck size={24} className="text-white/60" />}
      </span>
      <div className="min-w-0">
        <h2 className="text-lg font-semibold text-white">{activeType ? label(activeType) : status.badgeStatus && status.badgeStatus !== 'ACTIVE' ? 'Badge ' + status.badgeStatus.toLowerCase() : 'Not verified'}</h2>
        <p className="mt-0.5 text-sm text-white/65">{activeType ? 'Active badge' : 'No active verification badge'}</p>
      </div>
    </div>
    {status.plan && <p className="mt-3 text-sm text-white/70">Badge plan: {status.plan.name}</p>}
    {status.purchaseReference && <details className="mt-2 text-xs text-white/60"><summary className="cursor-pointer">Purchase reference</summary><p className="mt-1 break-all">{status.purchaseReference}</p></details>}
    {activeType && !member && <p className="mt-3 text-sm leading-relaxed text-white/70">Your badge is active even though you do not have an active creator subscription.</p>}
    <dl className="mt-4 divide-y divide-white/10 border-t border-white/10 text-sm">
      {rows.map(([name, value]) => <div key={name} className="flex flex-wrap items-start justify-between gap-2 py-2.5"><dt className="text-white/65">{name}</dt><dd className="min-w-0 max-w-full break-words sm:max-w-[60%] sm:text-right font-medium text-white">{value}</dd></div>)}
    </dl>
  </section>;
}

type Data = { status: VerificationStatus; plans: BadgePurchasePlan[]; purchases: VerificationPurchaseRecord[]; history: VerificationHistory[] };
function CenterSession({ token, allowRequest }: { token: string; allowRequest: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<BadgePurchasePlan | null>(null);
  const [compare, setCompare] = useState(false);
  const [requestType, setRequestType] = useState('CREATOR');
  const [requestOpen, setRequestOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [requestMessage, setRequestMessage] = useState('');
  const [requestError, setRequestError] = useState('');
  const generation = useRef(0);
  const requestLock = useRef(false);
  const load = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true); setError('');
    try {
      const [status, plans, purchases, history] = await Promise.all([
        getVerificationStatus(token), getBadgePurchasePlans(token), getVerificationPurchases(token), getVerificationHistory(token),
      ]);
      if (current === generation.current) setData({ status, plans: Array.isArray(plans) ? plans : [], purchases: purchases.purchases || [], history: Array.isArray(history) ? history : [] });
    } catch {
      if (current === generation.current) setError('Could not refresh verification. Please try again.');
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, [token]);
  useEffect(() => { void load(); return () => { generation.current += 1; }; }, [load]);
  const submit = async () => {
    if (requestLock.current) return;
    requestLock.current = true; setSubmitting(true); setRequestMessage(''); setRequestError('');
    try {
      await submitVerificationRequest(token, { requestType });
      setRequestMessage('Verification request submitted.'); setRequestOpen(false); void load();
    } catch (reason: any) { setRequestError(reason?.message || 'Could not submit your request.'); }
    finally { requestLock.current = false; setSubmitting(false); }
  };
  if (!data) return <div className="space-y-3" aria-busy={loading}>{loading ? <><div className="skeleton h-40 rounded-xl" /><div className="skeleton h-24 rounded-xl" /></> : <section className={panel} role="alert"><AlertCircle size={20} /><p className="my-3 text-sm">{error}</p><button onClick={() => void load()} className={action + ' bg-white/10'}>Try again</button></section>}</div>;
  const { status, plans, purchases, history } = data;
  const activeType = activeBadgeType(status);
  const suspended = status.badgeStatus === 'SUSPENDED';
  const canChoose = (plan: BadgePurchasePlan) => !loading && !error && canSelectBadgePlan(status, plan.badgeType);
  return <div className="space-y-4 pb-6" aria-busy={loading}>
    <div className="flex items-center justify-between gap-2"><p className="text-sm text-white/65">Manage your badge and membership.</p><button type="button" onClick={() => void load()} disabled={loading} aria-label="Refresh verification" className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-white/70 hover:bg-white/10 disabled:opacity-50"><RefreshCw size={18} className={loading ? 'animate-spin' : ''}/></button></div>
    {error && <p role="alert" className="rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-200">{error} Showing the last loaded status; purchases are disabled until refreshed.</p>}
    <VerificationSummary status={status}/>
    <section className={panel}>
      <h2 className="font-semibold text-white">Verification benefits</h2>
      <div className="mt-3 space-y-2 text-sm text-white/80">
        <p className="flex items-start gap-2"><Check size={16} className="mt-0.5 shrink-0 text-theme-accent-bright"/> Blue and Gold display an official badge across VANTA.</p>
        <p className="flex items-start gap-2"><Check size={16} className="mt-0.5 shrink-0 text-theme-accent-bright"/> Gold plans include Creator Studio access, subject to account eligibility.</p>
      </div>
    </section>
    <section className={panel}>
      <button type="button" onClick={() => setCompare(v => !v)} aria-expanded={compare || !activeType} className="flex min-h-11 w-full items-center justify-between gap-2 text-left font-semibold text-white" disabled={!activeType}><span>{activeType ? 'Compare verification plans' : 'Available verification plans'}</span>{activeType && <ChevronRight size={18} className={compare ? 'rotate-90' : ''}/>}</button>
      {activeType && <p className="text-sm text-white/65">{activeType === 'GOLD' ? 'Your Gold badge is active. Additional self-purchases are unavailable while it remains active.' : 'Your Blue badge is active. You can explore Gold upgrades.'}</p>}
      {(compare || !activeType) && <div className="mt-3 space-y-4">
        {(['BLUE', 'GOLD'] as const).map(type => {
          const rows = plans.filter(p => p.badgeType === type).sort((a,b) => a.sortOrder-b.sortOrder);
          if (!rows.length) return null;
          const unavailable = suspended || (activeType === 'GOLD' || activeType === type);
          return <div key={type}><h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-white"><VerificationBadge type={type} size="sm"/>{label(type)}</h3>
            <div className="divide-y divide-white/10 rounded-lg border border-white/10">{rows.map(plan => <div key={plan.id} className="flex items-center justify-between gap-3 p-3"><div className="min-w-0"><p className="text-sm font-medium text-white">{plan.name}</p><p className="mt-0.5 text-xs text-white/65">{plan.durationLabel}{plan.description ? ` · ${plan.description}` : ""}</p>{plan.durationMonths > 1 && <p className="text-xs text-white/65">${(plan.priceUSD / plan.durationMonths).toFixed(2)}/month equivalent</p>}</div><div className="shrink-0 text-right"><p className="text-base font-semibold tabular-nums text-white">${plan.priceUSD.toFixed(2)}</p>{!unavailable && <button type="button" disabled={!canChoose(plan)} onClick={() => setSelected(plan)} className={action + ' mt-1 bg-theme-accent-bright text-black disabled:opacity-50'}>{activeType ? 'Upgrade' : 'Select'}</button>}</div></div>)}</div>
          </div>;
        })}
        {!plans.length && <p className="text-sm text-white/65">No verification plans are currently available.</p>}
        {suspended && <p className="text-sm text-white/65">Purchases are unavailable while your badge is suspended.</p>}
      </div>}
    </section>
    {allowRequest && !activeType && <section className={panel}>
      <button type="button" onClick={() => setRequestOpen(v => !v)} className="flex min-h-11 w-full items-center justify-between text-left font-semibold" aria-expanded={requestOpen}>Request verification <ChevronRight size={18}/></button>
      {requestOpen && <div className="space-y-3"><label className="block text-sm">Request type<select value={requestType} onChange={e => setRequestType(e.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-white/10 bg-[var(--surface)] p-2">{['CREATOR','BUSINESS','INDIVIDUAL'].map(type => <option key={type} value={type}>{words(type)}</option>)}</select></label><button type="button" disabled={submitting} onClick={() => void submit()} className={action + ' bg-theme-accent-bright text-black disabled:opacity-50'}>{submitting ? 'Submitting…' : 'Submit request'}</button></div>}
      {requestMessage && <p role="status" className="text-sm text-emerald-300">{requestMessage}</p>}
      {requestError && <p role="alert" className="text-sm text-red-300">{requestError}</p>}
    </section>}
    <details className={panel}><summary className="min-h-11 cursor-pointer font-semibold text-white">Verification history <span className="ml-1 text-sm font-normal text-white/60">({history.length})</span></summary>
      {history.length ? <ul className="divide-y divide-white/10">{history.map(item => <li key={item.id} className="flex justify-between gap-3 py-3 text-sm"><span>{historyLabel(item.action)}</span><time className="shrink-0 text-white/60">{date(item.createdAt) || 'Date unavailable'}</time></li>)}</ul> : <p className="text-sm text-white/65">No verification history yet.</p>}
    </details>
    <details className={panel}><summary className="min-h-11 cursor-pointer font-semibold text-white">Purchase history <span className="ml-1 text-sm font-normal text-white/60">({purchases.length})</span></summary>
      {purchases.length ? <ul className="divide-y divide-white/10">{purchases.map(p => <li key={p.id} className="flex justify-between gap-3 py-3 text-sm"><div className="min-w-0"><p>{p.plan?.name || 'Verified Badge'}</p><p className="text-xs text-white/60">{date(p.createdAt) || 'Date unavailable'} · {words(p.status)}</p></div><span className="shrink-0 font-medium">{p.amount.toFixed(2)} {p.currency}</span></li>)}</ul> : <p className="text-sm text-white/65">No badge purchases yet.</p>}
    </details>
    {selected && <PurchaseModal open plan={selected} onClose={() => setSelected(null)} onSuccess={() => { setSelected(null); void load(); }}/>}
  </div>;
}

export default function VerificationCenter({ allowRequest = false }: { allowRequest?: boolean }) {
  const { token, isLoading, user } = useAuth();
  if (isLoading) return <div className="skeleton h-40 rounded-xl" aria-label="Loading verification"/>;
  if (!token) return <section className={panel}><h2 className="font-semibold">Sign in to manage verification</h2><Link href="/login" className={action + ' mt-3 bg-theme-accent-bright text-black'}>Sign in</Link></section>;
  // A new authenticated session cannot inherit another account's status or modal.
  return <CenterSession key={user?.id || token} token={token} allowRequest={allowRequest}/>;
}
