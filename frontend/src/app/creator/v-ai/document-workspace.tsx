'use client';
import {useEffect,useRef,useState} from 'react';
import {FileText,Square,Copy,Trash2} from 'lucide-react';
import {streamVAiDocument} from '@/lib/vAiStream';
const button='vc-focus inline-flex min-h-11 items-center gap-2 rounded-lg border border-console-border px-3 text-sm disabled:opacity-40';
const MAX=48*1024;
export default function VAiDocumentWorkspace({token}:{token:string}){
 const [open,setOpen]=useState(false),[file,setFile]=useState<{name:string;text:string}|null>(null),[question,setQuestion]=useState('Summarize the key points of this document.'),[output,setOutput]=useState(''),[busy,setBusy]=useState(false),[reading,setReading]=useState(false),[notice,setNotice]=useState('');
 const pending=useRef<AbortController|null>(null),alive=useRef(true),generation=useRef(0);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;generation.current++;pending.current?.abort();};},[]);
 const select=async(f:File)=>{
  const seq=++generation.current;setReading(true);setFile(null);setOutput('');setNotice('');
  try{
   if(!/\.(txt|md|csv|json|log)$/i.test(f.name)||!f.size||f.size>MAX)throw new Error('Select a UTF-8 TXT, MD, CSV, JSON or LOG file up to 48 KiB.');
   const text=new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer());
   if(!text.trim()||text.length>12000||text.replace(/\r\n?/g,'\n').split('\n').length>500||/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uFFFD]/.test(text))throw new Error('Text must contain up to 12,000 characters and 500 lines, without binary data.');
   if(alive.current&&seq===generation.current)setFile({name:f.name,text});
  }catch(e){if(alive.current&&seq===generation.current)setNotice(e instanceof Error?e.message:'Cannot read document');}
  finally{if(alive.current&&seq===generation.current)setReading(false);}
 };
 const run=async()=>{
  if(pending.current||reading||!file||!question.trim())return;
  const c=new AbortController();pending.current=c;setBusy(true);setOutput('');setNotice('');
  let result='';
  try{await streamVAiDocument(token,file.text,question,c.signal,t=>{result+=t;});if(alive.current&&!c.signal.aborted)setOutput(result);}
  catch(e){if(alive.current)setNotice(c.signal.aborted?'Analysis stopped. Its reservation may remain.':e instanceof Error?e.message:'Analysis failed');}
  finally{pending.current=null;if(alive.current)setBusy(false);}
 };
 const clear=()=>{generation.current++;setFile(null);setOutput('');setNotice('');setReading(false);};
 return <section className="vc-panel space-y-3 p-3">
  <button className={button} aria-expanded={open} onClick={()=>setOpen(v=>!v)}><FileText size={18}/> Document analysis</button>
  {open&&<div className="space-y-3">
   <p className="text-xs text-console-text-2">Select one UTF-8 text file. Its contents and your question are sent to OpenAI for analysis and safety checks. VANTA does not save the file or result in your chat history. Do not upload secrets or files you lack permission to share. Verify AI answers and source lines.</p>
   <label className={button}>Choose file<input type="file" aria-label="Select document" accept=".txt,.md,.csv,.json,.log" disabled={busy||reading} className="max-w-[180px]" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void select(f);}}/></label>
   {reading&&<p role="status">Reading document…</p>}
   {file&&<p className="break-all text-sm">{file.name} · {file.text.length.toLocaleString()} characters</p>}
   <textarea aria-label="Document question" className="w-full rounded-xl border border-console-border bg-console-bg2 p-3 text-sm" rows={3} maxLength={2000} disabled={busy} value={question} onChange={e=>setQuestion(e.target.value)}/>
   <div className="flex flex-wrap gap-2"><button className={button+' text-console-gold'} disabled={!file||busy||reading||!question.trim()} onClick={()=>void run()}>Analyze document</button><button className={button} disabled={!busy} onClick={()=>pending.current?.abort()}><Square size={16}/> Stop</button><button className={button} disabled={busy} onClick={clear}><Trash2 size={16}/> Remove document</button></div>
   {busy&&<p role="status">Analyzing document…</p>}
   {output&&<div className="space-y-2"><div className="whitespace-pre-wrap break-words rounded-xl border border-console-border p-3 text-sm">{output}</div><button className={button} onClick={()=>{void navigator.clipboard.writeText(output).then(()=>setNotice('Copied.')).catch(()=>setNotice('Clipboard unavailable. Select and copy the text.'));}}><Copy size={16}/> Copy answer</button></div>}
   {notice&&<p role="status" className="text-sm">{notice}</p>}
  </div>}
 </section>;
}
