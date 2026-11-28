'use client';
import { useEffect,useState,useCallback,useRef } from 'react';
import { useAuth } from '@/context/AuthContext';
import { apiGet,apiPost } from '@/lib/apiClient';
type Row={id:string;kind:string;state:string;amountCents:number|null;currency:string;targetCurrency:string|null;targetAmount:number|null;fee:number|null;platformFeeCents:number|null;expiresAt:string|null;providerStatus:string|null;simulated:boolean;funded:boolean};
export default function SandboxFiatPanel({onChanged}:{onChanged:()=>void}){
 const {token}=useAuth();
 const [enabled,setEnabled]=useState(false),[rows,setRows]=useState<Row[]>([]),[currency,setCurrency]=useState('EUR'),[beneficiary,setBeneficiary]=useState(''),[amount,setAmount]=useState('25'),[quote,setQuote]=useState<Row|null>(null),[pin,setPin]=useState(''),[otp,setOtp]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const locked=useRef(false);
 const refresh=useCallback(async()=>{if(token)setRows(await apiGet<Row[]>('/api/wallets/sandbox-fiat',token,{skipCache:true}));},[token]);
 useEffect(()=>{if(!token)return;let live=true;apiGet<{wiseCreatorSandbox?:boolean}>('/api/wallets/shop-capabilities',token,{skipCache:true}).then(async data=>{if(!live)return;setEnabled(data.wiseCreatorSandbox===true);if(data.wiseCreatorSandbox)await refresh();}).catch(()=>{if(live)setEnabled(false);});return()=>{live=false;};},[token,refresh]);
 async function act(path:string,body:Record<string,unknown>,isQuote=false){
  if(!token||locked.current)return;
  locked.current=true;setBusy(true);setError('');
  try{const result=await apiPost<Row>('/api/wallets/sandbox-fiat'+path,body,token,undefined,{noRetry:true});if(isQuote)setQuote(result);else setQuote(null);await refresh();onChanged();}
  catch{setError('Sandbox operation not confirmed. Refresh the list before retrying.');}
  finally{setPin('');setOtp('');setBusy(false);locked.current=false;}
 }
 if(!enabled)return null;
 const input='w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 text-sm',button='min-h-11 rounded-lg border border-[var(--border)] px-3 text-sm disabled:opacity-40';
 const banks=rows.filter(r=>r.kind==='WISE_BENEFICIARY'&&r.state==='COMPLETED');
 const payouts=rows.filter(r=>r.kind==='WISE_PAYOUT');
 return <section className="rounded-xl border border-[var(--border)] p-4 space-y-3"><h2 className="font-semibold">Bank withdrawal · sandbox</h2><p className="text-xs text-[var(--text-secondary)]">Synthetic EUR/GBP bank fixtures only. No actual bank details or real funds are collected. Wallet balances here must be isolated test balances.</p>
 {error&&<p role="alert" className="text-sm text-red-400">{error}</p>}
 <button type="button" className={button} disabled={busy} onClick={()=>void refresh().catch(()=>setError('Status unavailable'))}>Refresh</button>
 <label className="block text-sm">Test bank currency<select className={input} value={currency} onChange={e=>setCurrency(e.target.value)}><option>EUR</option><option>GBP</option></select></label>
 <label className="block text-sm">Wallet PIN<input className={input} type="password" autoComplete="off" inputMode="numeric" maxLength={6} value={pin} onChange={e=>setPin(e.target.value)}/></label>
 <label className="block text-sm">Authenticator code (if enabled)<input className={input} autoComplete="one-time-code" maxLength={12} value={otp} onChange={e=>setOtp(e.target.value)}/></label>
 <button type="button" className={button} disabled={busy||!/^\d{4,6}$/.test(pin)} onClick={()=>void act('/beneficiary',{targetCurrency:currency,syntheticConsent:true,pinCode:pin,twoFactorCode:otp})}>Register synthetic bank</button>
 <label className="block text-sm">Registered test bank<select className={input} value={beneficiary} onChange={e=>{setBeneficiary(e.target.value);setQuote(null);}}><option value="">Select bank</option>{banks.map(b=><option key={b.id} value={b.id}>{b.currency} sandbox bank</option>)}</select></label>
 <label className="block text-sm">Gross USD amount<input className={input} inputMode="decimal" value={amount} onChange={e=>{setAmount(e.target.value);setQuote(null);}}/></label>
 <button type="button" className={button} disabled={busy||!beneficiary||!/^\d+(\.\d{1,2})?$/.test(amount)||Number(amount)<23||Number(amount)>1000} onClick={()=>void act('/quote',{beneficiaryId:beneficiary,amountCents:Math.round(Number(amount)*100)},true)}>Get sandbox quote</button>
 {quote&&<div className="space-y-2 rounded-lg bg-[var(--surface)] p-3 text-sm"><p>Reserve USD {((quote.amountCents||0)/100).toFixed(2)}</p><p>Platform fee: USD {((quote.platformFeeCents||0)/100).toFixed(2)}</p><p>Wise fee: USD {quote.fee?.toFixed(2)}</p><p>Estimated recipient: {quote.targetCurrency} {quote.targetAmount?.toFixed(2)}</p><p>Expires: {quote.expiresAt}</p><button type="button" className={button} disabled={busy||!/^\d{4,6}$/.test(pin)} onClick={()=>void act('/'+encodeURIComponent(quote.id)+'/reserve',{confirm:true,pinCode:pin,twoFactorCode:otp})}>Confirm test earnings reservation</button></div>}
 {payouts.map(p=><div key={p.id} className="rounded-lg border border-[var(--border)] p-3 text-sm space-y-1"><p>{p.targetCurrency} · USD {((p.amountCents||0)/100).toFixed(2)} · {p.state}</p><p>{p.providerStatus||'Not submitted'} · no real funds sent</p><button type="button" className={button} disabled={busy} onClick={()=>void act('/'+encodeURIComponent(p.id)+'/track',{})}>Check status</button>{p.state==='RESERVED'&&<button type="button" className={button} disabled={busy} onClick={()=>void act('/'+encodeURIComponent(p.id)+'/cancel',{})}>Cancel unsent request</button>}</div>)}
 </section>;
}
