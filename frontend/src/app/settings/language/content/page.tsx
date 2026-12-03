'use client';

import {useEffect,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import PageHeader from '@/components/ui/PageHeader';
import {useAuth} from '@/context/AuthContext';
import {locales,localeNames,type Locale} from '@/lib/i18n/config';
import {useToast} from '@/components/ui/Toast';
import {apiGet,apiPut} from '@/lib/apiClient';

const englishNames=new Intl.DisplayNames(['en'],{type:'language'});
export default function ContentLanguagesPage() {
  const {token}=useAuth();
  const toast=useToast();
  const router=useRouter();
  const [selected,setSelected]=useState<Locale[]>([]);
  const [ready,setReady]=useState(false);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [revision,setRevision]=useState(0);
  const lock=useRef(false);
  const generation=useRef(0);
  useEffect(()=>{
    const current=++generation.current;
    setReady(false);setSelected([]);setError('');
    if(!token)return;
    const controller=new AbortController();
    apiGet<{contentLanguages?:unknown}>('/api/settings/privacy',token,{skipCache:true,signal:controller.signal}).then(data=>{
      if(current!==generation.current||controller.signal.aborted)return;
      const raw=data.contentLanguages;
      if(!Array.isArray(raw)){setError('Content language settings are not available yet.');return;}
      setSelected(locales.filter(code=>raw.includes(code)));setReady(true);
    }).catch(()=>{if(!controller.signal.aborted&&current===generation.current)setError('Could not load content languages.');});
    return()=>{controller.abort();generation.current++;};
  },[token,revision]);
  const save=async()=>{
    if(!token||!ready||lock.current)return;
    lock.current=true;setSaving(true);setError('');
    const current=generation.current;
    try{
      await apiPut('/api/settings/privacy',{contentLanguages:selected},token);
      if(current!==generation.current)return;
      toast.success('Language preferences saved');router.replace('/settings/language');
    }catch{if(current===generation.current)setError('Could not save preferences. Try again.');}
    finally{lock.current=false;setSaving(false);}
  };
  return <div className="space-y-4 pb-24">
    <PageHeader sticky bleed title="Select language" back="/settings/language" />
    <p className="text-sm text-[var(--text-secondary)]">Choose languages to prioritize in suggested posts, Reels, trends and creators. Language recognition is approximate; other content may still appear. Your choices follow your account.</p>
    {error&&<div role="alert" className="text-sm text-red-400">{error}{!ready&&<button type="button" onClick={()=>setRevision(v=>v+1)} className="ms-2 underline">Retry</button>}</div>}
    <div className="space-y-0">
      {[...locales].sort((a,b)=>a==='en'?-1:b==='en'?1:(englishNames.of(a)??a).localeCompare(englishNames.of(b)??b)).map(code=><label key={code} className="flex min-h-11 items-center justify-between gap-4 px-2 text-sm text-[var(--text-primary)]">
        <span>{englishNames.of(code)}{code==='en'?'':' – '+localeNames[code]}</span><input type="checkbox" disabled={!ready||saving} checked={selected.includes(code)} onChange={event=>setSelected(previous=>event.target.checked?[...previous,code]:previous.filter(value=>value!==code))} className="h-5 w-5 accent-[var(--settings-accent)]" />
      </label>)}
    </div>
    <div className="sticky bottom-0 flex justify-end bg-[var(--surface)] p-3"><button type="button" disabled={!ready||saving} onClick={()=>void save()} className="rounded-full bg-[var(--active)] px-6 py-2.5 font-semibold text-[var(--background)] disabled:opacity-50">{saving?'Saving…':'Done'}</button></div>
  </div>;
}
