'use client';

import { Loader2, Search, X } from 'lucide-react';

export default function SubscriberSearch({label, placeholder, value, onChange, busy = false}: {
  label: string; placeholder: string; value: string; onChange: (value: string) => void; busy?: boolean;
}) {
  return <div className="vanta-subscriber-search flex min-h-12 w-full items-center gap-3 rounded-xl border px-3">
    <Search size={19} className="shrink-0"/>
    <input type="search" aria-label={label} value={value} placeholder={placeholder} onChange={event => onChange(event.target.value)} className="min-w-0 flex-1"/>
    {busy ? <Loader2 size={17} className="shrink-0 animate-spin"/> : value && <button type="button" aria-label={'Clear ' + label.toLowerCase()} onClick={() => onChange('')} className="grid h-10 w-10 shrink-0 place-items-center"><X size={17}/></button>}
  </div>;
}
