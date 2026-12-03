'use client';

import {useEffect,useState} from 'react';
import {useRouter} from 'next/navigation';
import PageHeader from '@/components/ui/PageHeader';
import {useAuth} from '@/context/AuthContext';
import {locales,localeNames,type Locale} from '@/lib/i18n/config';
import {useToast} from '@/components/ui/Toast';

export default function ContentLanguagesPage() {
  const {user}=useAuth();
  const toast=useToast();
  const router=useRouter();
  const key=user?.id ? 'vanta-content-languages:'+user.id : null;
  const [selected,setSelected]=useState<Locale[]>([]);
  const [ready,setReady]=useState(false);
  useEffect(()=>{
    setReady(false);setSelected([]);
    if(!key)return;
    try {
      const raw:unknown=JSON.parse(localStorage.getItem(key)??'[]');
      if(Array.isArray(raw))setSelected(locales.filter(code=>raw.includes(code)));
      setReady(true);
    } catch {toast.error('Could not load content languages');}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[key]);
  const save=()=>{
    if(!key||!ready)return;
    try {
      localStorage.setItem(key,JSON.stringify(selected));
      toast.success('Language preferences saved on this device');
      router.replace('/settings/language');
    } catch {toast.error('Could not save preferences');}
  };
  return <div className="space-y-4 pb-24">
    <PageHeader sticky bleed title="Select language" back="/settings/language" />
    <p className="text-sm text-[var(--text-secondary)]">Choose your preferred content languages. These selections are saved on this device; recommendation filtering is not yet connected.</p>
    <div className="space-y-0">
      {[...locales].sort((a,b)=>localeNames[a].localeCompare(localeNames[b])).map(code=><label key={code} className="flex min-h-11 items-center justify-between gap-4 px-2 text-sm text-[var(--text-primary)]">
        <span>{new Intl.DisplayNames(['en'],{type:'language'}).of(code)}{code==='en'?'':' – '+localeNames[code]}</span><input type="checkbox" disabled={!ready} checked={selected.includes(code)} onChange={event=>setSelected(previous=>event.target.checked?[...previous,code]:previous.filter(value=>value!==code))} className="h-5 w-5 accent-[var(--settings-accent)]" />
      </label>)}
    </div>
    <div className="sticky bottom-0 flex justify-end bg-[var(--surface)] p-3"><button type="button" disabled={!ready} onClick={save} className="rounded-full bg-[var(--active)] px-6 py-2.5 font-semibold text-[var(--background)] disabled:opacity-50">Done</button></div>
  </div>;
}
