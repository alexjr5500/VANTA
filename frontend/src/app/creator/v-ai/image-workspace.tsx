'use client';
import {useEffect,useRef,useState} from 'react';
import {ImagePlus,Download,Square,RotateCcw} from 'lucide-react';
import {API_BASE_URL,authHeaders} from '@/lib/api';
const button='vc-focus inline-flex min-h-11 items-center gap-2 rounded-lg border border-console-border px-3 text-sm disabled:opacity-40';
const MAX=4*1024*1024;
function readImage(file:File):Promise<string>{
 return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onerror=()=>reject(new Error('Image could not be read'));reader.onload=()=>{const value=String(reader.result);resolve(value.slice(value.indexOf(',')+1));};reader.readAsDataURL(file);});
}
export default function VAiImageWorkspace({token,editing}:{token:string;editing:boolean}){
 const [open,setOpen]=useState(false),[prompt,setPrompt]=useState(''),[size,setSize]=useState('1024x1024'),[file,setFile]=useState<File|null>(null),[output,setOutput]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const pending=useRef<AbortController|null>(null),url=useRef(''),alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;pending.current?.abort();if(url.current)URL.revokeObjectURL(url.current);};},[]);
 const run=async()=>{
  if(pending.current||!prompt.trim()||(file&&!editing))return;
  const controller=new AbortController();pending.current=controller;setBusy(true);setNotice('');
  try{
   const image=file?await readImage(file):undefined;
   const r=await fetch(API_BASE_URL+'/api/creator/v-ai/images',{method:'POST',cache:'no-store',signal:controller.signal,headers:{...authHeaders(token),'Content-Type':'application/json'},body:JSON.stringify({prompt,size,...(image?{image}:{})})});
   if(!r.ok){const d=await r.json().catch(()=>({}));throw new Error(typeof d.error==='string'?d.error:'Image request failed');}
   if(r.headers.get('content-type')?.split(';')[0]!=='image/png')throw new Error('Invalid image response');
   const blob=await r.blob();if(!blob.size||blob.size>10*1024*1024)throw new Error('Invalid image size');
   if(!alive.current||controller.signal.aborted)return;
   if(url.current)URL.revokeObjectURL(url.current);
   url.current=URL.createObjectURL(blob);setOutput(url.current);
  }catch(e){if(alive.current)setNotice(controller.signal.aborted?'Request stopped. Its reservation may remain.':e instanceof Error?e.message:'Image unavailable');}
  finally{pending.current=null;if(alive.current)setBusy(false);}
 };
 const clear=()=>{if(url.current)URL.revokeObjectURL(url.current);url.current='';setOutput('');};
 return <section className="vc-panel space-y-3 p-3">
  <button className={button} aria-expanded={open} onClick={()=>setOpen(v=>!v)}><ImagePlus size={18}/> Image studio</button>
  {open&&<div className="space-y-3">
   <p className="text-xs text-console-text-2">Prompts and reference images are sent to OpenAI for processing and safety checks. Results are not saved to your VANTA account. Download them before leaving. AI-generated images may contain errors.</p>
   <textarea className="w-full rounded-xl border border-console-border bg-console-bg2 p-3 text-sm" aria-label="Image instructions" maxLength={2000} rows={3} disabled={busy} value={prompt} onChange={e=>setPrompt(e.target.value)} placeholder={file?'Describe the changes you want':'Describe the image you want to create'}/>
   <div className="flex flex-wrap gap-2">
    <select aria-label="Image size" className={button} disabled={busy} value={size} onChange={e=>setSize(e.target.value)}><option value="1024x1024">Square</option><option value="1024x1536">Portrait</option><option value="1536x1024">Landscape</option></select>
    {editing&&<label className={button}>Reference image<input type="file" aria-label="Reference image" accept="image/png,image/jpeg,image/webp" disabled={busy} className="max-w-[150px]" onChange={e=>{const f=e.target.files?.[0];if(f&&f.size>0&&f.size<=MAX&&['image/png','image/jpeg','image/webp'].includes(f.type)){setFile(f);setNotice('');}else{setFile(null);setNotice('Select a PNG, JPEG or WebP up to 4 MB.');}e.target.value='';}}/></label>}
    {file&&<button className={button} disabled={busy} onClick={()=>setFile(null)}>Remove reference</button>}
    <button className={button+' bg-console-gold-soft text-console-gold'} disabled={busy||!prompt.trim()} onClick={()=>void run()}>{file?'Edit image':'Generate image'}</button>
    <button className={button} disabled={!busy} onClick={()=>pending.current?.abort()}><Square size={16}/> Stop</button>
   </div>
   {file&&<p className="break-all text-xs">Reference: {file.name}</p>}
   {busy&&<p role="status" className="text-sm">Creating image…</p>}
   {output&&<div className="space-y-2"><img src={output} alt="V-Ai generated image" className="mx-auto max-h-[65vh] max-w-full rounded-xl object-contain"/><div className="flex flex-wrap gap-2"><a className={button} href={output} download="v-ai-image.png"><Download size={16}/> Download</a><button className={button} disabled={busy||!prompt.trim()} onClick={()=>void run()}><RotateCcw size={16}/> Generate again</button><button className={button} disabled={busy} onClick={clear}>Clear image</button></div></div>}
   {notice&&<p role="status" className="text-sm">{notice}</p>}
  </div>}
 </section>;
}
