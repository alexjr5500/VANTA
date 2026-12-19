'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { AlertCircle, CalendarDays, Check, ChevronRight, RefreshCw, ShieldCheck, History, Receipt } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import Avatar from '@/components/ui/Avatar';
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
const panel = 'border-b border-[var(--border)] py-6 sm:py-8';
const action = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-theme-accent-bright';

export function VerificationSummary({ status }: { status: VerificationStatus }) {
  const { user } = useAuth();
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
  return <section className="space-y-5 py-5" aria-label="Current verification">
    <div className="flex items-center gap-4">
      <Avatar src={user?.avatarUrl || user?.avatar} userId={user?.id} alt={user?.username || 'Profile'} size="2xl" className={activeType === 'GOLD' ? 'border-2 border-amber-400' : activeType === 'BLUE' ? 'border-2 border-sky-400' : ''}/>
      <div className="min-w-0"><h2 className="flex items-center gap-2 text-2xl font-bold"><span className="truncate">{user?.username || 'Your account'}</span>{activeType && <VerificationBadge type={activeType} size="lg"/>}</h2>
      <p className="mt-2 text-sm font-semibold">{activeType ? label(activeType) : 'Not verified'}</p><p className="mt-1 text-sm text-[var(--text-secondary)]">{member ? 'Active creator membership' : membershipLabel(status)}</p></div>
    </div>
    <div className="flex items-center gap-3 rounded-xl bg-[var(--surface)] p-4 text-sm"><CalendarDays size={20}/>{member && status.autoRenew && date(status.renewalDate) ? 'Renews on ' + date(status.renewalDate) : expiry ? 'Badge valid until ' + expiry : activeType ? 'No scheduled badge expiry' : 'No active badge'}</div>
    <Link href="/verification/badge" className={action + ' w-full bg-theme-accent-bright text-black'}>{activeType ? 'View badge plans' : 'Get verified'}</Link>
    <div className="space-y-4 border-t border-[var(--border)] pt-5"><h3 className="text-xl font-semibold">Your benefits</h3>
    {activeType && <p className="flex items-center gap-3 text-sm"><ShieldCheck size={21}/> Official {label(activeType)} badge <Check size={18} className="ml-auto text-emerald-500"/></p>}
    {status.canAccessCreatorStudio && <Link href="/creator" className="flex items-center gap-3 text-sm"><ShieldCheck size={21}/> Creator Studio access <ChevronRight size={18} className="ml-auto"/></Link>}
    {!activeType && !status.canAccessCreatorStudio && <p className="text-sm text-[var(--text-secondary)]">Explore available badge plans.</p>}</div>
    <details className="rounded-xl bg-[var(--surface)] p-4"><summary className="cursor-pointer font-semibold">Membership details</summary><dl className="mt-4 space-y-3 text-sm">{rows.map(([name,value]) => <div key={name} className="flex flex-wrap justify-between gap-2"><dt className="text-[var(--text-secondary)]">{name}</dt><dd>{value}</dd></div>)}</dl>{status.plan && <p className="mt-3 text-sm">Badge plan: {status.plan.name}</p>}{status.purchaseReference && <p className="mt-3 break-all text-xs">Purchase reference: {status.purchaseReference}</p>}</details>
  </section>;
}

type Data = { status: VerificationStatus; plans: BadgePurchasePlan[]; purchases: VerificationPurchaseRecord[]; history: VerificationHistory[] };
function CenterSession({ token, allowRequest }: { token: string; allowRequest: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<BadgePurchasePlan | null>(null);
  const [badgeType, setBadgeType] = useState<'BLUE' | 'GOLD'>('BLUE');
  const [choiceId, setChoiceId] = useState<string | null>(null);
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
  const choice = plans.find(p => p.id === choiceId);
  return <div className="space-y-2 pb-8 sm:space-y-4" aria-busy={loading}>
    <div className="flex items-center justify-between gap-2"><p className="text-sm text-[var(--text-secondary)]">{allowRequest ? "Manage your account verification" : "Compare badge benefits and pricing"}</p><button type="button" onClick={() => void load()} disabled={loading} aria-label="Refresh verification" className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-white/10 disabled:opacity-50"><RefreshCw size={18} className={loading ? 'animate-spin' : ''}/></button></div>
    {error && <p role="alert" className="rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-200">{error} Showing the last loaded status; purchases are disabled until refreshed.</p>}
    {allowRequest ? <><VerificationSummary status={status}/></> : <section className="py-5"><h2 className="text-2xl font-semibold tracking-tight">Choose your verified badge</h2><p className="mt-2 text-sm text-[var(--text-secondary)]">{activeType ? `Your current badge is ${label(activeType)}.` : "Compare available badge plans below."}</p></section>}
    {!allowRequest && (<section className="space-y-5 py-2">
      <div className="grid grid-cols-2 gap-3" aria-label="Badge type">{(['BLUE','GOLD'] as const).map(type => <button key={type} type="button" aria-pressed={badgeType === type} onClick={() => {setBadgeType(type);setChoiceId(null);}} className={'flex min-h-20 items-center gap-3 rounded-xl border p-3 text-left ' + (badgeType === type ? type === 'BLUE' ? 'border-sky-400 bg-sky-500/10' : 'border-amber-400 bg-amber-500/10' : 'border-[var(--border)] bg-[var(--surface)]')}><VerificationBadge type={type} size="lg"/><span><b className="block">{type === 'BLUE' ? 'Blue' : 'Gold'}</b><small className="text-[var(--text-secondary)]">Verification</small></span></button>)}</div>
      <article className="rounded-2xl bg-[var(--surface)] p-5 sm:p-7">
        <div className="flex items-center gap-4"><VerificationBadge type={badgeType} size="lg"/><h2 className="text-2xl font-bold">{label(badgeType)}</h2></div>
        <p className="mt-4 text-sm text-[var(--text-secondary)]">{badgeType === 'BLUE' ? 'Display an official Blue verification badge on your profile.' : 'Display an official Gold badge and access Creator Studio when eligible.'}</p>
        <div className="my-5 space-y-3 text-sm"><p className="flex items-center gap-3"><Check size={19} className="text-theme-accent-bright"/> Official VANTA verification badge</p>{badgeType === 'GOLD' && <p className="flex items-center gap-3"><Check size={19} className="text-amber-400"/> Creator Studio access, subject to eligibility</p>}</div>
        <h3 className="mb-3 font-semibold">Choose your plan</h3>
        <div className="space-y-2">{plans.filter(p => p.badgeType === badgeType).sort((a,b) => a.sortOrder-b.sortOrder).map(plan => <button key={plan.id} type="button" disabled={!canChoose(plan)} aria-pressed={choiceId === plan.id} onClick={() => setChoiceId(plan.id)} className={'flex w-full items-center gap-3 rounded-xl border p-4 text-left disabled:opacity-60 ' + (choiceId === plan.id ? 'border-theme-accent-bright' : 'border-[var(--border)]')}><span className={'h-4 w-4 shrink-0 rounded-full border ' + (choiceId === plan.id ? 'bg-theme-accent-bright' : 'border-[var(--text-secondary)]')}/><span className="min-w-0 flex-1"><b className="block text-sm">{plan.name}</b><small className="block text-[var(--text-secondary)]">{plan.durationLabel}</small>{plan.description && <small className="block text-[var(--text-secondary)]">{plan.description}</small>}</span><b className="shrink-0 tabular-nums">{'$' + plan.priceUSD.toFixed(2)}</b></button>)}</div>
        {!plans.some(p => p.badgeType === badgeType) && <p className="text-sm text-[var(--text-secondary)]">No plans currently available.</p>}
        {(suspended || activeType === 'GOLD' || activeType === badgeType) && <p role="status" className="mt-4 rounded-lg border border-[var(--border)] p-3 text-sm">{suspended ? 'Purchases are unavailable while your badge is suspended.' : activeType === badgeType ? 'This badge is currently active on your account.' : 'Your active Gold badge prevents additional self-purchases.'}</p>}
      </article>
      {choice && canChoose(choice) && <section aria-label="Selected plan summary" className="mt-6 border-t border-[var(--border)] pt-5">
        <h3 className="text-lg font-semibold">Your selection</h3>
        <dl className="my-4 space-y-3 text-sm"><div className="flex justify-between gap-3"><dt>Badge</dt><dd>{label(choice.badgeType)}</dd></div><div className="flex justify-between gap-3"><dt>Plan</dt><dd>{choice.name}</dd></div><div className="flex justify-between gap-3"><dt>Validity</dt><dd>{choice.durationLabel}</dd></div><div className="flex justify-between gap-3 border-t border-[var(--border)] pt-3 font-semibold"><dt>Plan price</dt><dd>USD {choice.priceUSD.toFixed(2)}</dd></div></dl>
        <button type="button" onClick={() => setSelected(choice)} className={action + ' w-full bg-theme-accent-bright text-black'}>Continue to payment</button>
        <p className="mt-2 text-xs text-[var(--text-secondary)]">Review the current price and available payment methods at checkout.</p>
      </section>}
    </section>)}
    {allowRequest && !activeType && <section className={panel}>
      <button type="button" onClick={() => setRequestOpen(v => !v)} className="flex min-h-11 w-full items-center justify-between text-left font-semibold" aria-expanded={requestOpen}>Request verification <ChevronRight size={18}/></button>
      {requestOpen && <div className="space-y-3"><label className="block text-sm">Request type<select value={requestType} onChange={e => setRequestType(e.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2">{['CREATOR','BUSINESS','INDIVIDUAL'].map(type => <option key={type} value={type}>{words(type)}</option>)}</select></label><button type="button" disabled={submitting} onClick={() => void submit()} className={action + ' bg-theme-accent-bright text-black disabled:opacity-50'}>{submitting ? 'Submitting…' : 'Submit request'}</button></div>}
      {requestMessage && <p role="status" className="text-sm text-emerald-300">{requestMessage}</p>}
      {requestError && <p role="alert" className="text-sm text-red-300">{requestError}</p>}
    </section>}
    {allowRequest && <>
    <details className={panel}><summary className="min-h-11 cursor-pointer font-semibold text-[var(--text-primary)]"><History size={19} className="mr-2 inline"/> Activity history <span className="ml-1 text-sm font-normal text-[var(--text-secondary)]">({history.length})</span></summary>
      {history.length ? <ul className="divide-y divide-[var(--border)]">{history.map(item => <li key={item.id} className="flex flex-wrap justify-between gap-3 py-3 text-sm"><span>{historyLabel(item.action)}</span><time className="text-[var(--text-secondary)]">{date(item.createdAt) || 'Date unavailable'}</time></li>)}</ul> : <p className="text-sm text-[var(--text-secondary)]">No verification history yet.</p>}
    </details>
    <details className={panel}><summary className="min-h-11 cursor-pointer font-semibold text-[var(--text-primary)]"><Receipt size={19} className="mr-2 inline"/> Purchase history <span className="ml-1 text-sm font-normal text-[var(--text-secondary)]">({purchases.length})</span></summary>
      {purchases.length ? <ul className="divide-y divide-[var(--border)]">{purchases.map(p => <li key={p.id} className="flex justify-between gap-3 py-3 text-sm"><div className="min-w-0"><p>{p.plan?.name || 'Verified Badge'}</p><p className="text-xs text-[var(--text-secondary)]">{date(p.createdAt) || 'Date unavailable'} · {words(p.status)}</p></div><span className="shrink-0 font-medium">{p.amount.toFixed(2)} {p.currency}</span></li>)}</ul> : <p className="text-sm text-[var(--text-secondary)]">No badge purchases yet.</p>}
    </details>
    </>}
    {selected && <PurchaseModal open plan={selected} onClose={() => setSelected(null)} onSuccess={() => { setSelected(null); setChoiceId(null); void load(); }}/>}
  </div>;
}

export default function VerificationCenter({ allowRequest = false }: { allowRequest?: boolean }) {
  const { token, isLoading, user } = useAuth();
  if (isLoading) return <div className="skeleton h-40 rounded-xl" aria-label="Loading verification"/>;
  if (!token) return <section className={panel}><h2 className="font-semibold">Sign in to manage verification</h2><Link href="/login" className={action + ' mt-3 bg-theme-accent-bright text-black'}>Sign in</Link></section>;
  // A new authenticated session cannot inherit another account's status or modal.
  return <CenterSession key={user?.id || token} token={token} allowRequest={allowRequest}/>;
}
