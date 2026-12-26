'use client';

import PageHeader from '@/components/ui/PageHeader';
import {SettingsToggle,useLocalPrefs} from '@/components/settings/SettingsUI';
import {CONTENT_PREFS_KEY} from '@/lib/useContentPrefs';
import {NETWORK_POLICY_DEFAULTS} from '@/lib/mediaNetworkPolicy';
import {useEffect,useRef,useState} from 'react';
import {MoreVertical,X} from 'lucide-react';

const defaults={autoplay:true,homeAutoplay:false,lowerData:false,quality:'auto',...NETWORK_POLICY_DEFAULTS};
const choices=[{value:'always',label:'Mobile data & Wi-Fi'},{value:'wifi',label:'Wi-Fi only'},{value:'never',label:'Never'}];
const rows=[{key:'imagePolicy',label:'High-quality images'},{key:'videoPolicy',label:'High-quality video'},{key:'autoplayPolicy',label:'Video autoplay'}] as const;
type Key=typeof rows[number]['key'];
export default function DataUsagePage(){
  const {prefs,set,hydrated,saveError}=useLocalPrefs(CONTENT_PREFS_KEY,defaults);
  const [open,setOpen]=useState<Key|null>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{if(open)dialog.current?.showModal();else dialog.current?.close();},[open]);
  const label=(key:Key)=>choices.find(o=>o.value===prefs[key])?.label??'Existing preference';
  const heading=rows.find(o=>o.key===open)?.label??'Media preference';
  return <div className="space-y-5 pb-24">
    <PageHeader sticky bleed title="Data usage" back="/settings/storage" />
    <p className="text-xs leading-relaxed text-[var(--text-secondary)]">Limit how VANTA uses your network data. These settings affect all accounts on this device.</p>
    <div className="flex items-center gap-4 py-3">
      <div className="flex-1"><p className="text-sm font-semibold">Data saver</p><p className="mt-1 text-xs text-[var(--text-secondary)]">When enabled, videos won’t autoplay and supported media loads at lower quality.</p></div>
      <SettingsToggle label="Data saver" checked={prefs.lowerData} disabled={!hydrated} onChange={v=>set('lowerData',v)}/>
    </div>
    <div>
      {rows.map(row=><button key={row.key} type="button" disabled={!hydrated} onClick={()=>setOpen(row.key)} className="flex min-h-14 w-full items-center gap-3 text-start disabled:opacity-50">
        <span className="flex-1 text-sm font-medium">{row.label}</span><span className="text-xs text-[var(--text-secondary)]">{label(row.key)}</span><MoreVertical size={18}/>
      </button>)}
    </div>
    <p className="text-xs text-[var(--text-secondary)]">Wi-Fi only requires a confirmed Wi-Fi connection. Reduced-quality versions are available for supported public media; other media may require the original file.</p>
    {saveError&&<p role="alert" className="text-sm text-red-400">{saveError}</p>}
    <dialog data-vanta-origin-menu ref={dialog} onCancel={()=>setOpen(null)} onClose={()=>setOpen(null)} aria-label={heading} className="fixed inset-x-0 bottom-0 top-auto m-0 mx-auto w-full max-w-lg rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] p-4 pb-[max(16px,env(safe-area-inset-bottom))] text-[var(--text-primary)] backdrop:bg-black/60">
      <div className="flex items-center justify-between border-b border-[var(--border)] pb-2"><h2 className="font-semibold">{heading}</h2><button type="button" aria-label="Close" onClick={()=>setOpen(null)} className="grid h-11 w-11 place-items-center"><X size={20}/></button></div>
      {choices.map(o=><label key={o.value} className="flex min-h-14 items-center justify-between gap-3 text-sm"><span>{o.label}</span><input type="radio" name="network-policy" checked={open!==null&&prefs[open]===o.value} onChange={()=>{if(open)set(open,o.value);setOpen(null);}} className="h-5 w-5 accent-[var(--settings-accent)]"/></label>)}
    </dialog>
  </div>;
}
