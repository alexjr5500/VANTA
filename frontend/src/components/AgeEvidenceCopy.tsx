'use client';

import { useState, useEffect } from 'react';
import { apiPost } from '@/lib/apiClient';

type Grant = { requestId: string | null; expiresAt?: string; approved: boolean };
type Evidence = { selfie: string; identityDocument: string };
export default function AgeEvidenceCopy({ token, reviewId }: { token: string; reviewId: string }) {
  const [grant,setGrant] = useState<Grant|null>(null);
  const [images,setImages] = useState<Evidence|null>(null);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  useEffect(() => {
    if (!images) return;
    const timer=window.setTimeout(()=>setImages(null),60_000);
    const clear=()=>setImages(null);
    window.addEventListener('pagehide',clear);
    document.addEventListener('visibilitychange',clear);
    return ()=>{window.clearTimeout(timer);window.removeEventListener('pagehide',clear);document.removeEventListener('visibilitychange',clear);};
  },[images]);
  const action=async(kind:'request'|'status'|'redeem'|'cancel')=>{
    if(busy)return;
    setBusy(true);setMessage('');setImages(null);
    try {
      const path='/api/auth/age-review/evidence-copy';
      if(kind==='redeem'){
        const result=await apiPost<Evidence>(path,{action:kind,requestId:grant?.requestId},token,undefined,{noRetry:true});
        setImages(result);setGrant(null);
      }else if(kind==='cancel'){
        await apiPost(path,{action:kind,requestId:grant?.requestId},token,undefined,{noRetry:true});
        setGrant(null);setMessage('Request cancelled.');
      }else{
        setGrant(await apiPost<Grant>(path,{action:kind},token,undefined,{noRetry:true}));
      }
    }catch{setMessage('Evidence or authorization unavailable. Check your request status or contact privacy support.');}
    finally{setBusy(false);}
  };
  return <section className="space-y-2 border-t border-[var(--border)] pt-3" aria-label="Secure evidence copy">
    <h3 className="font-semibold">Request a copy of your submitted evidence</h3>
    <p>Only your own active review evidence is available here. Privacy support must independently verify your identity before approving a request. Stay signed in on this device; authorization expires within ten minutes.</p>
    <p>Contact privacy support with the review and request references, not your ID images. Review: <span className="break-all">{reviewId}</span></p>
    {grant?.requestId && <p role="status" className="break-all">Request: {grant.requestId} · {grant.approved?'Approved':'Awaiting approval'}{grant.expiresAt?' · Expires '+new Date(grant.expiresAt).toLocaleTimeString():''}</p>}
    <div className="flex flex-wrap gap-3">
      <button type="button" disabled={busy} onClick={()=>void action('request')} className="underline">Request copy</button>
      <button type="button" disabled={busy} onClick={()=>void action('status')} className="underline">Check approval</button>
      {grant?.approved && <button type="button" disabled={busy} onClick={()=>void action('redeem')} className="underline">Receive copy</button>}
      {grant?.requestId && <button type="button" disabled={busy} onClick={()=>void action('cancel')} className="underline">Cancel request</button>}
    </div>
    {message && <p role="status">{message}</p>}
    {images && <div className="space-y-2">
      <p>Save these files only on a trusted device. This display clears after one minute or when you leave it.</p>
      <a className="block underline" download="age-review-selfie.jpg" href={'data:image/jpeg;base64,'+images.selfie}>Save selfie</a>
      <a className="block underline" download="age-review-identity-document.jpg" href={'data:image/jpeg;base64,'+images.identityDocument}>Save identity document</a>
      <button type="button" onClick={()=>setImages(null)} className="underline">Close copy</button>
    </div>}
  </section>;
}
