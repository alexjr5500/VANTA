'use client';
import {useEffect,useRef,useState} from 'react';
import {FileText,Square,Copy,Trash2} from 'lucide-react';
import {streamVAiDocument} from '@/lib/vAiStream';
import {API_BASE_URL,authHeaders} from '@/lib/api';
const button='vc-focus inline-flex min-h-11 items-center gap-2 rounded-lg border border-console-border px-3 text-sm disabled:opacity-40';
type Source={name:string;text:string};
const MAX=48*1024;
function readBase64(file:File,signal:AbortSignal):Promise<string>{
 return new Promise((resolve,reject)=>{const r=new FileReader();const abort=()=>r.abort();if(signal.aborted){reject(new Error('Cancelled'));return;}signal.addEventListener('abort',abort,{once:true});r.onloadend=()=>signal.removeEventListener('abort',abort);r.onerror=()=>reject(new Error('Cannot read file'));r.onabort=()=>reject(new Error('Cancelled'));r.onload=()=>resolve(String(r.result).split(',')[1]);r.readAsDataURL(file);});
}
async function extract(file:File,token:string,signal:AbortSignal):Promise<Source>{
 const binary=/\.(pdf|docx|xlsx)$/i.test(file.name);
 if(!file.size||file.size>(binary?2*1024*1024:MAX)||file.name.length>200||(!binary&&!/\.(txt|md|csv|json|log)$/i.test(file.name)))throw new Error('Choose supported files within the size limit.');
 let text:string;
 if(binary){
  const data=await readBase64(file,signal);
  const r=await fetch(API_BASE_URL+'/api/creator/v-ai/documents/extract',{method:'POST',signal,cache:'no-store',headers:{...authHeaders(token),'Content-Type':'application/json'},body:JSON.stringify({name:file.name,data})});
  const result=await r.json().catch(()=>({}));if(!r.ok||typeof result.text!=='string')throw new Error(typeof result.error==='string'?result.error:'Extraction failed');text=result.text;
 }else text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
 text=text.replace(/\r\n?/g,'\n');
 if(!text.trim()||text.length>12000||text.split('\n').length>500||/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uFFFD]/.test(text))throw new Error('Document contains no valid bounded text.');
 return {name:file.name,text};
}
export default function VAiDocumentWorkspace({token,provider='openai',initialOpen=false}:{token:string;provider?:'groq'|'openai';initialOpen?:boolean}){
 const [open,setOpen]=useState(initialOpen),[files,setFiles]=useState<Source[]>([]),[question,setQuestion]=useState('Summarize the key points of these documents.'),[output,setOutput]=useState(''),[busy,setBusy]=useState(false),[reading,setReading]=useState(false),[notice,setNotice]=useState('');
 const pending=useRef<AbortController|null>(null),alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;pending.current?.abort();};},[]);
 const select=async(selected:File[])=>{
  if(pending.current||!selected.length)return;
  const c=new AbortController();pending.current=c;setReading(true);setNotice('');setOutput('');
  try{
   if(files.length+selected.length>3)throw new Error('Select up to three documents.');
   const next=[...files];
   for(const file of selected){const source=await extract(file,token,c.signal);next.push(source);if(c.signal.aborted)throw new Error('Cancelled');}
   if(next.reduce((n,f)=>n+f.text.length,0)>12000||next.reduce((n,f)=>n+new TextEncoder().encode(f.text).length,0)>MAX||next.reduce((n,f)=>n+f.text.split('\n').length,0)>500)throw new Error('Combined document limit: 12,000 characters, 48 KiB of text, 500 lines.');
   if(provider==='groq'&&new TextEncoder().encode(JSON.stringify(next)).length>2200)throw new Error('Free analysis supports small extracts. Choose a shorter document.');
   if(alive.current&&!c.signal.aborted)setFiles(next);
  }catch(e){if(alive.current)setNotice(c.signal.aborted?'Extraction stopped.':e instanceof Error?e.message:'Cannot read documents');}
  finally{pending.current=null;if(alive.current)setReading(false);}
 };
 const run=async()=>{
  if(pending.current||!files.length||!question.trim())return;
  const c=new AbortController();pending.current=c;setBusy(true);setOutput('');setNotice('');let result='';
  try{await streamVAiDocument(token,files,question,c.signal,t=>{result+=t;});if(alive.current&&!c.signal.aborted)setOutput(result);}
  catch(e){if(alive.current)setNotice(c.signal.aborted?'Analysis stopped. Its reservation may remain.':e instanceof Error?e.message:'Analysis failed');}
  finally{pending.current=null;if(alive.current)setBusy(false);}
 };
 const clear=()=>{setFiles([]);setOutput('');setNotice('');};
 const locked=busy||reading;
 return <section className="vc-panel space-y-3 p-3">
  <button className={button} aria-expanded={open} onClick={()=>setOpen(v=>!v)}><FileText size={18}/> Document analysis</button>
  {open&&<div className="space-y-3">
   <p className="text-xs text-console-text-2">Up to three PDF, DOCX, XLSX or UTF-8 text files. Office/PDF files (2 MiB each) are sent to VANTA for text extraction; only extracted text, names and your question are sent to {provider==='groq'?'Groq':'OpenAI'} for analysis and safety checks. {provider==='groq'?'Free analysis supports small text extracts only; longer documents may be rejected.':''} No saved file or chat history. Scans, embedded images and formulas are not executed or analyzed; cached spreadsheet values may be stale. Verify extracted text and citations.</p>
   <label className={button}>Choose files<input type="file" multiple aria-label="Select documents" accept=".pdf,.docx,.xlsx,.txt,.md,.csv,.json,.log" disabled={locked||files.length>=3} className="max-w-[180px]" onChange={e=>{const selected=Array.from(e.target.files||[]);e.target.value='';void select(selected);}}/></label>
   {reading&&<p role="status">Extracting text…</p>}
   {files.map((file,i)=><div key={i} className="space-y-1 rounded-lg border border-console-border p-2"><div className="flex flex-wrap items-center justify-between gap-2"><span className="break-all text-sm">D{i+1}: {file.name} · {file.text.length.toLocaleString()} characters</span><button className={button} disabled={locked} onClick={()=>{setFiles(old=>old.filter((_,j)=>i!==j));setOutput('');}}>Remove</button></div><details><summary className="cursor-pointer text-xs">View numbered source text</summary><div className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs">{file.text.split('\n').map((line,j)=>'D'+(i+1)+':L'+(j+1)+' '+line).join('\n')}</div></details></div>)}
   <textarea aria-label="Document question" className="w-full rounded-xl border border-console-border bg-console-bg2 p-3 text-sm" rows={3} maxLength={2000} disabled={locked} value={question} onChange={e=>setQuestion(e.target.value)}/>
   <div className="flex flex-wrap gap-2"><button className={button+' text-console-gold'} disabled={!files.length||locked||!question.trim()} onClick={()=>void run()}>Analyze documents</button><button className={button} disabled={!locked} onClick={()=>pending.current?.abort()}><Square size={16}/> Stop</button><button className={button} disabled={locked} onClick={clear}><Trash2 size={16}/> Clear all</button></div>
   {busy&&<p role="status">Analyzing documents…</p>}
   {output&&<div className="space-y-2"><div className="whitespace-pre-wrap break-words rounded-xl border border-console-border p-3 text-sm">{output}</div><button className={button} onClick={()=>{void navigator.clipboard.writeText(output).then(()=>setNotice('Copied.')).catch(()=>setNotice('Clipboard unavailable. Select and copy the text.'));}}><Copy size={16}/> Copy answer</button></div>}
   {notice&&<p role="status" className="text-sm">{notice}</p>}
  </div>}
 </section>;
}
