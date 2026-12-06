'use client';

import { useEffect, useState } from 'react';
import { apiPost } from '@/lib/apiClient';

type Grant = { requestId:string|null; expiresAt:string|null; purpose:string|null; approved:boolean; own:boolean; canApprove:boolean };
type Images = { selfie:string; identityDocument:string };
export default function HeldEvidenceAccess({token,reviewId,reference,reason}:{token:string;reviewId:string;reference:string;reason:string}) {
  const [grant,setGrant]=useState<Grant|null>(null);
  const [images,setImages]=useState<Images|null>(null);
  const [purpose,setPurpose]=useState(reason);
  const [confirmed,setConfirmed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  useEffect(()=>{
    if(!images)return;
    const clear=()=>setImages(null);
    const timer=window.setTimeout(clear,60_000);
    document.addEventListener('visibilitychange',clear);
    window.addEventListener('pagehide',clear);
    return()=>{window.clearTimeout(timer);document.removeEventListener('visibilitychange',clear);window.removeEventListener('pagehide',clear);};
  },[images]);
  const act=async(action:'status'|'request'|'approve'|'revoke'|'redeem')=>{
    if(busy||(action!=='status'&&!confirmed))return;
    setBusy(true);setImages(null);setMessage('');
    try {
      const path='/api/admin/age-reviews/'+encodeURIComponent(reviewId)+'/hold/access';
      const payload={action,reference,requestId:grant?.requestId,purpose,confirmed};
      if(action==='redeem'){
        setImages(await apiPost<Images>(path,payload,token,undefined,{noRetry:true}));setGrant(null);
      }else if(action==='approve'||action==='revoke'){
        await apiPost(path,payload,token,undefined,{noRetry:true});
        setGrant(await apiPost<Grant>(path,{action:'status',reference},token,undefined,{noRetry:true}));
        setMessage(action==='approve'?'Independent authorization recorded.':'Authorization revoked.');
      }else{
        setGrant(await apiPost<Grant>(path,payload,token,undefined,{noRetry:true}));
      }
    }catch{setMessage('Held evidence or authorization unavailable. Refresh status and verify permissions.');}
    finally{setBusy(false);setConfirmed(false);}
  };
  return <section className="space-y-2 border-t border-[var(--border)] pt-2">
    <h4 className="font-semibold">Restricted custodian access</h4>
    <p>Only for an approved preservation purpose. A different senior administrator must approve each five-minute request. Do not save, copy or share the evidence.</p>
    <label className="block">Purpose<select value={purpose} onChange={e=>{setPurpose(e.target.value);setConfirmed(false);}} className="block w-full rounded border border-[var(--border)] bg-[var(--surface)] p-2">
      <option value={reason}>{reason==='LEGAL_CLAIM'?'Legal claim':'Regulatory request'}</option>
      <option value="PRIVACY_ACCESS_REVIEW">Privacy access review</option>
    </select></label>
    {grant?.requestId && <p role="status" className="break-all">Request {grant.requestId} · {grant.approved?'Approved':'Pending independent approval'} · {grant.purpose} · Expires {grant.expiresAt?new Date(grant.expiresAt).toLocaleTimeString():''}</p>}
    <label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} />I have verified the authorized purpose and necessity of this action independently of the request reference.</label>
    <div className="flex flex-wrap gap-3">
      <button type="button" disabled={busy} onClick={()=>void act('status')} className="underline">Check access</button>
      <button type="button" disabled={busy||!confirmed} onClick={()=>void act('request')} className="underline">Request access</button>
      {grant?.canApprove && <button type="button" disabled={busy||!confirmed} onClick={()=>void act('approve')} className="underline">Approve independently</button>}
      {grant?.own&&grant.approved && <button type="button" disabled={busy||!confirmed} onClick={()=>void act('redeem')} className="underline">View once</button>}
      {grant?.requestId && <button type="button" disabled={busy||!confirmed} onClick={()=>void act('revoke')} className="underline">Revoke access</button>}
    </div>
    {message&&<p role="status">{message}</p>}
    {images&&<div className="space-y-2">
      <p>Private display clears after one minute or when leaving the view. No onward disclosure is authorized.</p>
      <img alt="Preserved selfie" src={'data:image/jpeg;base64,'+images.selfie} className="max-h-[480px] w-full object-contain"/>
      <img alt="Preserved identity document" src={'data:image/jpeg;base64,'+images.identityDocument} className="max-h-[480px] w-full object-contain"/>
      <button type="button" onClick={()=>setImages(null)} className="underline">Close evidence</button>
    </div>}
  </section>;
}
