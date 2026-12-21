'use client';

import { useState, useEffect, useCallback } from 'react';
import { apiGet, apiPost } from '@/lib/apiClient';
import HeldEvidenceAccess from './HeldEvidenceAccess';
import { isSyntheticAgeReview, ageReviewDecisionError } from './ageReviewDecision';

type Review = { id: string; claimedDob: string; createdAt: string; expiresAt: string; syntheticPilot?: boolean; user: { id: string; username: string } };
type Evidence = { selfie: string; identityDocument: string };
type HoldQueue = { total:number; overdue:number; checkedAt:string; holds:{id:string;holdReference:string;holdReason:string;holdReviewAt:string;holdOverdueNotifiedAt:string|null;overdue:boolean}[] };
export default function AgeReviewQueue({ token }: { token: string }) {
  const [rows,setRows] = useState<Review[]>([]);
  const [enabled,setEnabled] = useState(false);
  const [copyEnabled,setCopyEnabled] = useState(false);
  const [holdAllowed,setHoldAllowed] = useState(false);
  const [heldAccessEnabled,setHeldAccessEnabled] = useState(false);
  const [openHold,setOpenHold] = useState<string|null>(null);
  const [holdQueue,setHoldQueue] = useState<HoldQueue|null>(null);
  const [holdError,setHoldError] = useState('');
  const [copyReviewId,setCopyReviewId] = useState('');
  const [copyRequestId,setCopyRequestId] = useState('');
  const [copyConfirmed,setCopyConfirmed] = useState(false);
  const [selected,setSelected] = useState<Review|null>(null);
  const [evidence,setEvidence] = useState<Evidence|null>(null);
  const [dob,setDob] = useState('');
  const [confirmed,setConfirmed] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const refresh = useCallback(async () => {
    setError('');
    try {
      const data = await apiGet<{enabled:boolean;evidenceCopyEnabled?:boolean;holdMonitoringAllowed?:boolean;heldAccessEnabled?:boolean;reviews:Review[]}>('/api/admin/age-reviews',token,{skipCache:true});
      setRows(data.reviews); setEnabled(data.enabled); setCopyEnabled(data.evidenceCopyEnabled===true); setHoldAllowed(data.holdMonitoringAllowed===true); setHeldAccessEnabled(data.heldAccessEnabled===true);
    } catch { setRows([]); setEnabled(false); setCopyEnabled(false); setHoldAllowed(false); setHeldAccessEnabled(false); setOpenHold(null); setError('Unable to load the age review queue. Verify your admin session and permissions.'); }
  },[token]);
  useEffect(() => { void refresh(); },[refresh]);
  const refreshHolds=useCallback(async()=>{
    try {
      setHoldQueue(await apiGet<HoldQueue>('/api/admin/age-reviews/holds',token,{skipCache:true}));
      setHoldError('');
    } catch { setHoldQueue(null); setHoldError('Hold monitoring unavailable. Check authorization or retry.'); }
  },[token]);
  useEffect(()=>{
    if(!holdAllowed){setHoldQueue(null);return;}
    void refreshHolds();
    const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void refreshHolds();},60_000);
    return ()=>window.clearInterval(timer);
  },[holdAllowed,refreshHolds]);
  const close = () => { setSelected(null); setEvidence(null); setDob(''); setConfirmed(false); };
  const inspect = async (row:Review) => {
    close(); setBusy(true); setError(''); setNotice('');
    try {
      const images = await apiPost<Evidence>('/api/admin/age-reviews/'+encodeURIComponent(row.id)+'/evidence',{},token,undefined,{noRetry:true});
      setSelected(row); setEvidence(images);
    } catch { setError('Evidence unavailable. Verify that your session is authorized and the review has not expired.'); }
    finally { setBusy(false); }
  };
  const decide = async (decision:'APPROVED'|'REJECTED') => {
    if (!selected || !evidence || !confirmed || busy || (decision==='APPROVED' && (isSyntheticAgeReview(selected) || dob!==selected.claimedDob.slice(0,10)))) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await apiPost('/api/admin/age-reviews/'+encodeURIComponent(selected.id)+'/decision',{decision,confirmed:true,verifiedDob:decision==='APPROVED'?dob:undefined},token,undefined,{noRetry:true});
      close(); setNotice('Review '+decision.toLowerCase()+'.'); await refresh();
    } catch (cause) { setError(ageReviewDecisionError(cause)); }
    finally { setBusy(false); }
  };
  const authorizeCopy=async(action:'approve'|'revoke')=>{
    if(busy || !copyConfirmed || !copyReviewId.trim() || !copyRequestId.trim())return;
    setBusy(true);setError('');setNotice('');
    try{
      await apiPost('/api/admin/age-reviews/'+encodeURIComponent(copyReviewId.trim())+'/evidence-copy',{action,requestId:copyRequestId.trim(),confirmed:true},token,undefined,{noRetry:true});
      setNotice(action==='approve'?'Evidence copy authorized for the original requesting session.':'Evidence copy authorization revoked.');
      setCopyConfirmed(false);setCopyRequestId('');setCopyReviewId('');
    }catch{setError('Copy authorization unavailable. Senior administrator permissions, verified MFA and a valid request are required.');}
    finally{setBusy(false);}
  };
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-semibold">Age eligibility reviews</h2><button type="button" disabled={busy} onClick={() => {close(); void refresh();}} className="rounded-lg border border-[var(--border)] px-3 py-2">Refresh</button></div>
    <p className="text-sm text-[var(--text-secondary)]">Private identity evidence. Verify the person matches their government-issued photo ID and read the actual date of birth. Do not save, share or copy the images. Only approve a confirmed adult.</p>
    {error && <p role="alert" className="text-red-400">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!enabled && <p role="status">Age review is not enabled or secure evidence storage is unavailable.</p>}
    {rows.length===0 && enabled && <p>No pending reviews.</p>}
    {holdAllowed && <section className="space-y-3 rounded-lg border border-[var(--border)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Evidence-hold monitoring</h3><button type="button" onClick={()=>void refreshHolds()} className="underline">Refresh holds</button></div>
      <p className="text-sm text-[var(--text-secondary)]">Overdue holds require a documented review by the authorized custodian. Monitoring never releases or deletes held evidence.</p>
      {holdError && <p role="alert" className="text-red-400">{holdError}</p>}
      {holdQueue && <>
        <p role="status">{holdQueue.total} active · {holdQueue.overdue} overdue · Checked {new Date(holdQueue.checkedAt).toLocaleString()}</p>
        {holdQueue.total>holdQueue.holds.length && <p>Showing the first {holdQueue.holds.length} holds, oldest deadline first.</p>}
        {holdQueue.holds.map(hold=><div key={hold.id} className="space-y-1 rounded border border-[var(--border)] p-2 text-sm">
          <p className={hold.overdue?'font-semibold text-red-400':'font-medium'}>{hold.overdue?'Overdue — review required':'Review scheduled'}</p>
          <p>Review by {new Date(hold.holdReviewAt).toLocaleString()}</p>
          <p>{hold.holdReason==='LEGAL_CLAIM'?'Legal claim':'Regulatory request'}</p>
          <p className="break-all">Review: {hold.id}</p><p className="break-all">Hold: {hold.holdReference}</p>
          {hold.holdOverdueNotifiedAt && <p>Audit reminder recorded {new Date(hold.holdOverdueNotifiedAt).toLocaleString()}</p>}
          {heldAccessEnabled && <button type="button" className="underline" onClick={()=>setOpenHold(openHold===hold.id?null:hold.id)}>{openHold===hold.id?'Close custody access':'Custody access'}</button>}
          {heldAccessEnabled && openHold===hold.id && <HeldEvidenceAccess key={hold.holdReference} token={token} reviewId={hold.id} reference={hold.holdReference} reason={hold.holdReason} />}
        </div>)}
      </>}
    </section>}
    {copyEnabled && <section className="space-y-3 rounded-lg border border-[var(--border)] p-3">
      <h3 className="font-semibold">Privacy evidence-copy authorization</h3>
      <p className="text-sm">Senior administrators only. Use the references provided by the independently verified requester. Do not approve based on the references alone or request documents by email.</p>
      <label className="block">Review reference<input value={copyReviewId} onChange={e=>{setCopyReviewId(e.target.value);setCopyConfirmed(false);}} className="block w-full rounded border border-[var(--border)] bg-transparent p-2" /></label>
      <label className="block">Request reference<input value={copyRequestId} onChange={e=>{setCopyRequestId(e.target.value);setCopyConfirmed(false);}} className="block w-full rounded border border-[var(--border)] bg-transparent p-2" /></label>
      <label className="flex items-start gap-2"><input type="checkbox" checked={copyConfirmed} onChange={e=>setCopyConfirmed(e.target.checked)} />I independently verified the recipient and request before approval, or confirmed the need for revocation.</label>
      <div className="flex gap-3"><button type="button" disabled={busy||!copyConfirmed||!copyReviewId.trim()||!copyRequestId.trim()} onClick={()=>void authorizeCopy('approve')} className="underline">Authorize copy</button><button type="button" disabled={busy||!copyConfirmed||!copyReviewId.trim()||!copyRequestId.trim()} onClick={()=>void authorizeCopy('revoke')} className="underline">Revoke</button></div>
    </section>}
    {rows.map(row => <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border)] p-3">
      <div><p className="font-medium">@{row.user.username}</p>{isSyntheticAgeReview(row) && <p className="text-xs text-[var(--vanta-gold)]">Synthetic QA review · rejection only</p>}<p className="text-xs text-[var(--text-secondary)]">Submitted {new Date(row.createdAt).toLocaleString()} · Expires {new Date(row.expiresAt).toLocaleString()}</p></div>
      <button type="button" disabled={!enabled||busy} onClick={() => void inspect(row)} className="rounded-lg bg-[var(--vanta-gold)] px-3 py-2 font-semibold text-black disabled:opacity-50">Review evidence</button>
    </div>)}
    {selected && evidence && <div className="space-y-4 rounded-lg border border-[var(--border)] p-4">
      <div className="flex justify-between"><h3 className="font-semibold">Review @{selected.user.username}</h3><button type="button" disabled={busy} onClick={close}>Close</button></div>
      {isSyntheticAgeReview(selected) && <p role="status" className="rounded-lg border border-[var(--border)] p-3 text-sm">Synthetic QA review. These test images are not valid identity documents. Only rejection is permitted; rejecting this review does not restore account eligibility.</p>}
      <p>Claimed date of birth: {selected.claimedDob.slice(0,10)}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <figure><figcaption>Selfie</figcaption><img alt="Submitted selfie" src={'data:image/jpeg;base64,'+evidence.selfie} className="max-h-[500px] w-full object-contain" /></figure>
        <figure><figcaption>Government-issued photo ID</figcaption><img alt="Submitted identity document" src={'data:image/jpeg;base64,'+evidence.identityDocument} className="max-h-[500px] w-full object-contain" /></figure>
      </div>
      {!isSyntheticAgeReview(selected) && <label className="block">Verified date of birth from ID<input type="date" value={dob} onChange={e=>setDob(e.target.value)} className="mt-1 block rounded border border-[var(--border)] bg-transparent p-2" /></label>}
      <label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} />{isSyntheticAgeReview(selected) ? 'I inspected both test images and confirm rejection of this synthetic review.' : 'I inspected both images. I will approve only if the ID appears valid, the identity matches, and the verified date of birth confirms adulthood. Otherwise I will reject.'}</label>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy||!confirmed||isSyntheticAgeReview(selected)||dob!==selected.claimedDob.slice(0,10)} onClick={()=>void decide('APPROVED')} className="rounded-lg bg-[var(--vanta-gold)] px-4 py-2 font-semibold text-black disabled:opacity-50">Approve adult DOB</button>
        <button type="button" disabled={busy||!confirmed} onClick={()=>void decide('REJECTED')} className="rounded-lg border border-red-400 px-4 py-2 text-red-400 disabled:opacity-50">Reject review</button>
      </div>
    </div>}
  </section>;
}
