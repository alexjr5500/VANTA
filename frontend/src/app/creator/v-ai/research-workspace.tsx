'use client';
import {useEffect,useRef,useState} from 'react';
import {Globe,Square,Copy,ExternalLink,Trash2} from 'lucide-react';
import {API_BASE_URL,authHeaders} from '@/lib/api';
const button='vc-focus inline-flex min-h-11 items-center gap-2 rounded-lg border border-console-border px-3 text-sm disabled:opacity-40';
type Source={title:string;url:string};
type Result={parts:{text:string;citations?:number[]}[];sources:Source[];searchCalls:number};
function checkedResult(data:unknown):Result{
 const d=data as Result;
 if(!d||!Array.isArray(d.parts)||!Array.isArray(d.sources)||!d.sources.length||d.sources.length>40||d.parts.length>200||!Number.isInteger(d.searchCalls))throw new Error('Invalid research response');
 for(const s of d.sources){if(typeof s.title!=='string'||typeof s.url!=='string')throw new Error('Invalid source');const u=new URL(s.url);if(!['https:','http:'].includes(u.protocol)||u.username||u.password)throw new Error('Invalid source link');}
 for(const p of d.parts){if(typeof p.text!=='string'||(p.citations!==undefined&&(!Array.isArray(p.citations)||p.citations.some(i=>!Number.isInteger(i)||i<1||i>d.sources.length))))throw new Error('Invalid citation');}
 return d;
}
export default function VAiResearchWorkspace({token,deep}:{token:string;deep:boolean}){
 const [open,setOpen]=useState(false),[query,setQuery]=useState(''),[mode,setMode]=useState<'search'|'deep'>('search'),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[result,setResult]=useState<Result|null>(null),[notice,setNotice]=useState('');
 const pending=useRef<AbortController|null>(null),alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;pending.current?.abort();};},[]);
 const run=async()=>{
  if(pending.current||!confirmed||!query.trim()||(mode==='deep'&&!deep))return;
  const c=new AbortController();pending.current=c;setBusy(true);setResult(null);setNotice('');
  try{
   const r=await fetch(API_BASE_URL+'/api/creator/v-ai/research',{method:'POST',signal:c.signal,cache:'no-store',headers:{...authHeaders(token),'Content-Type':'application/json'},body:JSON.stringify({query,mode,publicWeb:true})});
   const d=await r.json().catch(()=>({}));
   if(!r.ok)throw new Error(typeof d.error==='string'?d.error:'Research unavailable');
   const value=checkedResult(d);if(alive.current&&!c.signal.aborted)setResult(value);
  }catch(e){if(alive.current)setNotice(c.signal.aborted?'Research stopped. Its reservation may remain.':e instanceof Error?e.message:'Research failed');}
  finally{pending.current=null;if(alive.current)setBusy(false);}
 };
 const copy=()=>{if(!result)return;const text=result.parts.map(p=>p.text+(p.citations||[]).map(i=>' ['+i+']').join('')).join('')+'\n\nSources:\n'+result.sources.map((s,i)=>'['+(i+1)+'] '+s.title+' — '+s.url).join('\n');void navigator.clipboard.writeText(text).then(()=>setNotice('Copied with sources.')).catch(()=>setNotice('Clipboard unavailable.'));};
 return <section className="vc-panel space-y-3 p-3">
  <button className={button} aria-expanded={open} onClick={()=>setOpen(v=>!v)}><Globe size={18}/> Web research</button>
  {open&&<div className="space-y-3">
   <p className="text-xs text-console-text-2">Search public websites through OpenAI. Your question may become a public web search query. Do not include private data, documents or credentials. No saved research history. Verify claims and source dates; cited sites are external and may be inaccurate.</p>
   <div className="flex flex-wrap gap-2"><button className={button} aria-pressed={mode==='search'} disabled={busy} onClick={()=>{setMode('search');setResult(null);}}>Web search</button>{deep&&<button className={button} aria-pressed={mode==='deep'} disabled={busy} onClick={()=>{setMode('deep');setResult(null);}}>Deep research</button>}</div>
   <textarea aria-label="Research question" className="w-full rounded-xl border border-console-border bg-console-bg2 p-3 text-sm" rows={3} maxLength={2000} disabled={busy} value={query} onChange={e=>{setQuery(e.target.value);setConfirmed(false);}} placeholder="What would you like to research?"/>
   <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>I confirm this question is appropriate for public web search.</label>
   <div className="flex flex-wrap gap-2"><button className={button+' text-console-gold'} disabled={busy||!confirmed||!query.trim()} onClick={()=>void run()}>{mode==='deep'?'Research topic':'Search the web'}</button><button className={button} disabled={!busy} onClick={()=>pending.current?.abort()}><Square size={16}/> Stop</button><button className={button} disabled={busy} onClick={()=>{setQuery('');setConfirmed(false);setResult(null);setNotice('');}}><Trash2 size={16}/> Clear</button></div>
   {busy&&<p role="status">Researching public sources…</p>}
   {result&&<div className="space-y-3"><div className="whitespace-pre-wrap break-words rounded-xl border border-console-border p-3 text-sm">{result.parts.map((p,i)=><span key={i}>{p.text}{p.citations?.map(n=><a key={n} href={result.sources[n-1].url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="mx-1 font-semibold text-console-gold underline" aria-label={'Source '+n+': '+result.sources[n-1].title}>[{n}]</a>)}</span>)}</div>
   <h3 className="font-semibold text-sm">Sources ({result.sources.length})</h3><ol className="space-y-2">{result.sources.map((s,i)=><li key={s.url} className="break-all text-sm"><a className="inline-flex items-center gap-1 text-console-gold underline" href={s.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">[{i+1}] {s.title||new URL(s.url).hostname}<ExternalLink size={14}/></a><p className="text-xs text-console-text-2">{new URL(s.url).hostname}</p></li>)}</ol><button className={button} onClick={copy}><Copy size={16}/> Copy with sources</button></div>}
   {notice&&<p role="status" className="text-sm">{notice}</p>}
  </div>}
 </section>;
}
