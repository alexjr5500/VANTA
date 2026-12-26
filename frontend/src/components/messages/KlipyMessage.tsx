'use client';
import { useEffect, useRef, useState } from 'react';
import { parseKlipyReference, resolveKlipyReference, type RemoteExpression } from '@/lib/klipyExpressions';
export default function KlipyMessage({token,content}:{token?:string|null;content?:string}) {
  const ref=parseKlipyReference(content);
  const [item,setItem]=useState<RemoteExpression|null>(null);
  const [phase,setPhase]=useState<'idle'|'loading'|'failed'>('idle');
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>{controller.current?.abort();controller.current=null;},[]);
  const load=async()=>{
    if(!ref||!token) return;
    controller.current?.abort();
    const c=new AbortController();controller.current=c;
    const timer=setTimeout(()=>c.abort(),12000);
    setItem(null);setPhase('loading');
    try {const result=await resolveKlipyReference(token,ref,c.signal);if(controller.current===c) {setItem(result);setPhase(result?'idle':'failed');}}
    catch{if(controller.current===c)setPhase('failed');}
    finally{clearTimeout(timer);}
  };
  return <div className="max-w-[min(65vw,230px)] px-2 py-2 text-sm">
    {item ? <>{/* eslint-disable-next-line @next/next/no-img-element */}<img className="max-h-56 rounded-lg object-contain" src={item.media} alt={item.name} referrerPolicy="no-referrer" loading="lazy" onError={()=>{setItem(null);setPhase('failed');}}/>{item.attribution&&<span className="block text-xs">{item.attribution}</span>}</> :
    <button type="button" disabled={!ref||!token||phase==='loading'} onClick={()=>void load()} className="min-h-11 px-2 text-left underline">{phase==='loading'?'Loading…':phase==='failed'?'Expression unavailable · retry':ref?'View '+(ref.kind==='gif'?'GIF':'sticker'):'Expression unavailable'}</button>}
    <span className="block pt-1 text-[10px] opacity-70">Powered by KLIPY · loads online</span>
  </div>;
}
