'use client';

import {useEffect,useRef,useState} from 'react';
import {Database,Images,Globe,Wifi,Trash2,MoreVertical,X} from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import {useToast} from '@/components/ui/Toast';
import {nativeDeviceStorage,useNativeSettings,type DeviceStorageStats,clearNativeHttpCache,supportsNativeHttpCache,supportsScopedNativeHttpCache} from '@/lib/nativeSettings';

type Category='media'|'network'|'web';
type Target=Category|'all'|'http';
const groups=[{id:'media',title:'Media storage',icon:Images},{id:'network',title:'Network cache',icon:Wifi},{id:'web',title:'Web storage',icon:Globe}] as const;
type Entry={cache:string;request:Request;category:Category;bytes:number|null};
function categoryOf(response:Response):Category{
  const type=(response.headers.get('content-type')??'').toLowerCase();
  if(/^(image|audio|video)\//.test(type))return 'media';
  if(type.includes('json'))return 'network';
  return 'web';
}
async function inspect():Promise<Entry[]>{
  if(typeof caches==='undefined')throw new Error('Cache Storage unavailable');
  const entries:Entry[]=[];
  for(const name of await caches.keys()){
    const cache=await caches.open(name);
    for(const request of await cache.keys()){
      const response=await cache.match(request);
      if(!response)continue;
      const length=response.headers.get('content-length');
      const bytes=length===null?null:Number(length);
      entries.push({cache:name,request,category:categoryOf(response),bytes:bytes!==null&&Number.isSafeInteger(bytes)&&bytes>=0?bytes:null});
    }
  }
  return entries;
}
function format(bytes:number){return bytes>=1073741824?(bytes/1073741824).toFixed(1)+' GB':bytes<1048576?(bytes/1024).toFixed(1)+' KB':(bytes/1048576).toFixed(1)+' MB';}
function summary(entries:Entry[]|null){
  if(!entries)return 'Unavailable';
  const known=entries.filter(e=>e.bytes!==null);
  if(known.length!==entries.length)return entries.length+' items (size unavailable)';
  return format(known.reduce((total,e)=>total+(e.bytes??0),0));
}

export default function DeviceSettingsPage(){
  const toast=useToast();
  const {settings}=useNativeSettings();
  const [device,setDevice]=useState<DeviceStorageStats|null>(null);
  const nativeCache=Boolean(settings?.nonce)&&supportsNativeHttpCache();
  const [entries,setEntries]=useState<Entry[]|null>(null);
  const [estimate,setEstimate]=useState<{usage?:number;quota?:number}|null>(null);
  const [revision,setRevision]=useState(0);
  const [loading,setLoading]=useState(true);
  const [target,setTarget]=useState<Target|null>(null);
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    let active=true;setLoading(true);
    void(async()=>{
      try{const value=await navigator.storage?.estimate?.();if(active)setEstimate(value??null);}catch{if(active)setEstimate(null);}
      try{const value=await inspect();if(active)setEntries(value);}catch{if(active)setEntries(null);}
      finally{if(active)setLoading(false);}
    })();
    return()=>{active=false;};
  },[revision]);
  useEffect(()=>{let active=true;void nativeDeviceStorage().then(value=>{if(active)setDevice(value);});return()=>{active=false;};},[settings?.nonce,revision]);
  useEffect(()=>{if(target)dialog.current?.showModal();else dialog.current?.close();},[target]);
  const close=()=>{if(!lock.current)setTarget(null);};
  const clear=async(selection:Target)=>{
    if(lock.current)return;
    lock.current=true;setBusy(true);
    // Close the web sheet before interacting with any native dialog.
    setTarget(null);dialog.current?.close();
    const scoped=selection==='all'&&nativeCache&&supportsScopedNativeHttpCache();
    try{
      if(selection==='http'||scoped){
        if(!await clearNativeHttpCache(scoped)){toast.error('Cache was not cleared','No browser cache items were removed.');return;}
        if(selection==='http'){toast.success('Network cache cleared');return;}
      }
      const selected=(await inspect()).filter(e=>selection==='all'||e.category===selection);
      let removed=0,failed=0;
      for(const e of selected){
        try{if(await(await caches.open(e.cache)).delete(e.request))removed++;}catch{failed++;}
      }
      if(selection==='all'&&nativeCache&&!scoped&&!(await clearNativeHttpCache()))failed++;
      if(failed)toast.error('Cache partially cleared',removed+' items removed; '+failed+' could not be cleared.');
      else toast.success(removed?removed+' cached items cleared':'No cached items to clear');
    }catch{toast.error('Could not clear cache','Please try again.');}
    finally{lock.current=false;setBusy(false);setTarget(null);setRevision(v=>v+1);}
  };
  const requestClear=(selection:Target)=>{
    if(lock.current)return;
    // New APKs use one native, VANTA-styled confirmation for the combined action.
    if(selection==='http'||(selection==='all'&&nativeCache&&supportsScopedNativeHttpCache()))void clear(selection);
    else setTarget(selection);
  };
  const title=target==='http'?'Android network cache':target==='all'?'Clear all storage':groups.find(g=>g.id===target)?.title??'';
  const usage=estimate?.usage,quota=estimate?.quota;
  const categoryColors=['var(--settings-accent)','rgb(var(--theme-accent-dark-rgb))','#777777'];
  const sizes=groups.map(g=>entries?.filter(e=>e.category===g.id&&e.bytes!==null).reduce((n,e)=>n+(e.bytes??0),0)??0);
  const percent=typeof usage==='number'&&typeof quota==='number'&&quota>0?Math.max(0,Math.min(100,usage/quota*100)):null;
  return <div className="space-y-5 pb-24">
    <PageHeader sticky bleed title="Manage storage" back="/settings/storage" actions={<button type="button" onClick={()=>setRevision(v=>v+1)} disabled={loading||busy} className="min-h-11 px-2 text-xs text-[var(--settings-accent-text)]">Refresh</button>}/>
    {device&&<div className="space-y-2"><p className="text-sm font-semibold">{format(device.total-device.available)} of {format(device.total)} device storage used</p><div role="progressbar" aria-label="Android data partition usage" aria-valuenow={Math.round((device.total-device.available)/device.total*100)} className="h-2 overflow-hidden rounded-full bg-[var(--surface-secondary)]"><div className="h-full bg-[var(--settings-accent)]" style={{width:(device.total-device.available)/device.total*100+'%'}}/></div><p className="text-xs text-[var(--text-secondary)]">Android data partition, all apps combined.</p>{device.appCacheBytes!==undefined&&<p className="text-xs text-[var(--text-secondary)]">Estimated total VANTA app cache: {format(device.appCacheBytes)} (not exclusively HTTP cache)</p>}</div>}
    <div className="space-y-2 py-2">
      <p className="text-sm font-semibold">{typeof usage==='number'?format(usage)+' used':'Storage usage unavailable'}{typeof quota==='number'?' of '+format(quota)+' browser quota':''}</p>
      {percent!==null&&<div role="progressbar" aria-label="Browser storage usage" aria-valuenow={Math.round(percent)} className="flex h-2 overflow-hidden rounded-full bg-[var(--surface-secondary)]">{sizes.map((size,i)=><div key={i} style={{background:categoryColors[i],width:Math.min(100,size/(quota??1)*100)+'%'}}/>)}<div className="h-full bg-[var(--text-muted)]" style={{width:Math.max(0,percent-sizes.reduce((n,s)=>n+s/(quota??1)*100,0))+'%'}}/></div>}
      <div className="flex flex-wrap gap-3 text-[10px] text-[var(--text-secondary)]">{groups.map((g,i)=><span key={g.id} className="flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{background:categoryColors[i]}}/>{g.title}</span>)}</div>
      <p className="text-xs text-[var(--text-secondary)]">Estimated VANTA origin storage, not total phone storage. Cache sizes use available response lengths; Android HTTP cache sizes cannot be measured here.</p>
    </div>
    <div>
      {groups.map(({id,title,icon:Icon})=><button key={id} type="button" disabled={loading||busy||entries===null} onClick={()=>requestClear(id)} className="flex min-h-14 w-full items-center gap-3 text-start disabled:opacity-50"><Icon size={20} className="text-[var(--text-secondary)]"/><span className="flex-1 text-sm font-medium">{title}</span><span className="text-xs text-[var(--text-secondary)]">{loading?'Loading…':summary(entries?.filter(e=>e.category===id)??null)}</span><MoreVertical size={18}/></button>)}
      {nativeCache&&<button type="button" disabled={busy} onClick={()=>requestClear('http')} className="flex min-h-14 w-full items-center gap-3 text-start"><Wifi size={20}/><span className="flex-1 text-sm font-medium">Android network cache</span><span className="text-xs text-[var(--text-secondary)]">Size unavailable</span><MoreVertical size={18}/></button>}
      <button type="button" disabled={loading||busy||entries===null} onClick={()=>requestClear('all')} className="flex min-h-14 w-full items-center gap-3 text-start text-red-400 disabled:opacity-50"><Trash2 size={20}/><span className="flex-1 text-sm font-medium">Clear all storage</span><span className="text-xs text-[var(--text-secondary)]">{loading?'Loading…':summary(entries)}</span><MoreVertical size={18}/></button>
    </div>
    <p className="flex items-start gap-2 text-xs text-[var(--text-secondary)]"><Database size={16} className="shrink-0"/>Only cached resources are cleared. Android network cache is included with confirmation when supported. Accounts, messages, downloads, preferences and drafts are not deleted. Cached resources may be downloaded again.</p>
    <dialog ref={dialog} onCancel={event=>{event.preventDefault();close();}} onClose={close} aria-label={title} className="fixed inset-x-0 bottom-0 top-auto m-0 mx-auto w-full max-w-lg rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] p-4 pb-[max(16px,env(safe-area-inset-bottom))] text-[var(--text-primary)] backdrop:bg-black/60">
      <div className="flex items-center justify-between"><Trash2 size={24} className="text-red-400"/><button type="button" aria-label="Close" onClick={close} disabled={busy} className="grid h-11 w-11 place-items-center"><X size={20}/></button></div>
      <h2 className="mt-2 font-semibold">{target==='all'?'Clear all cached storage?':'Clear '+title.toLowerCase()+'?'}</h2>
      <p className="mt-2 text-sm text-[var(--text-secondary)]">This removes selected cached resources. {target==='all'&&nativeCache&&!supportsScopedNativeHttpCache()&&'Your Android version also asks for network cache confirmation. '}VANTA may download them again. Your login, account, drafts, messages and downloads are preserved.</p>
      <div className="mt-4 flex gap-3"><button type="button" disabled={busy} onClick={close} className="min-h-11 flex-1 rounded-full bg-[var(--surface-secondary)] text-sm font-medium">Cancel</button><button type="button" disabled={busy} onClick={()=>{if(target)void clear(target);}} className="min-h-11 flex-1 rounded-full bg-red-600 text-sm font-semibold text-white disabled:opacity-50">{busy?'Clearing…':'Clear'}</button></div>
    </dialog>
  </div>;
}
