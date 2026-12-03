'use client';

import PageHeader from '@/components/ui/PageHeader';
import {SettingsToggle,useLocalPrefs} from '@/components/settings/SettingsUI';
import {CONTENT_PREFS_KEY} from '@/lib/useContentPrefs';
import {useEffect,useRef,useState} from 'react';
import {MoreVertical,X} from 'lucide-react';

const defaults={autoplay:true,homeAutoplay:false,lowerData:false,quality:'auto'};
const qualityOptions=[{value:'auto',label:'Automatic'},{value:'hd',label:'High definition'},{value:'sd',label:'Standard'}];

export default function DataUsagePage(){
  const {prefs,set,hydrated,saveError}=useLocalPrefs(CONTENT_PREFS_KEY,defaults);
  const [open,setOpen]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{if(open)dialog.current?.showModal();else dialog.current?.close();},[open]);
  return <div className="space-y-4 pb-24">
    <PageHeader sticky bleed title="Data usage" back="/settings/storage" />
    <p className="text-xs leading-relaxed text-[var(--text-secondary)]">Control network data usage on this device. These preferences are shared with Timeline settings.</p>
    <div className="flex items-center gap-4 py-3">
      <div className="flex-1"><p className="text-sm font-semibold">Data saver</p><p className="mt-1 text-xs text-[var(--text-secondary)]">Use lighter media where supported and reduce data consumption.</p></div>
      <SettingsToggle label="Data saver" checked={prefs.lowerData} disabled={!hydrated} onChange={v=>set('lowerData',v)}/>
    </div>
    <div className="divide-y divide-[var(--border)]">
      <button type="button" disabled={!hydrated} onClick={()=>setOpen(true)} className="flex min-h-14 w-full items-center gap-3 text-start">
        <span className="flex-1 text-sm font-medium">Video quality</span><span className="text-xs text-[var(--text-secondary)]">{qualityOptions.find(o=>o.value===prefs.quality)?.label??'Automatic'}</span><MoreVertical size={18}/>
      </button>
      <div className="flex min-h-14 items-center justify-between gap-4"><span className="text-sm font-medium">Video autoplay</span><SettingsToggle label="Video autoplay" checked={prefs.homeAutoplay} disabled={!hydrated} onChange={v=>set('homeAutoplay',v)}/></div>
      <div className="flex min-h-14 items-center justify-between gap-4"><span className="text-sm font-medium">Reels autoplay</span><SettingsToggle label="Reels autoplay" checked={prefs.autoplay} disabled={!hydrated} onChange={v=>set('autoplay',v)}/></div>
    </div>
    {saveError&&<p role="alert" className="text-sm text-red-400">{saveError}</p>}
    <dialog ref={dialog} onCancel={()=>setOpen(false)} onClose={()=>setOpen(false)} aria-label="Video quality" className="fixed inset-x-0 bottom-0 top-auto m-0 mx-auto w-full max-w-lg rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] p-4 pb-[max(16px,env(safe-area-inset-bottom))] text-[var(--text-primary)] backdrop:bg-black/60">
      <div className="flex items-center justify-between border-b border-[var(--border)] pb-2"><h2 className="font-semibold">Video quality</h2><button type="button" aria-label="Close" onClick={()=>setOpen(false)} className="grid h-11 w-11 place-items-center"><X size={20}/></button></div>
      {qualityOptions.map(o=><label key={o.value} className="flex min-h-14 items-center justify-between gap-3 text-sm"><span>{o.label}</span><input type="radio" name="video-quality" checked={prefs.quality===o.value} onChange={()=>{set('quality',o.value);setOpen(false);}} className="h-5 w-5 accent-[var(--settings-accent)]"/></label>)}
    </dialog>
  </div>;
}
