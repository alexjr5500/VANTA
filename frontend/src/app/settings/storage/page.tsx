'use client';
import {Database,Gauge,ChevronRight} from 'lucide-react';
import Link from 'next/link';
import PageHeader from '@/components/ui/PageHeader';
import {useScrollRestore} from '@/components/settings/SettingsUI';
import {settingsLinkWithReturn} from '@/lib/settingsPersistence';

export default function CategoryPage(){
  const saveScroll=useScrollRestore();
  const rows=[{path:'/settings/device',title:'Manage storage',icon:Database},{path:'/settings/storage/data-usage',title:'Data usage',icon:Gauge}];
  return <div className="space-y-4 pb-24">
    <PageHeader sticky bleed title="Storage and Data" back="/settings"/>
    <div>{rows.map(({path,title,icon:Icon})=><Link key={path} href={settingsLinkWithReturn(path,'/settings/storage')} onClick={saveScroll} prefetch={false} className="flex min-h-16 items-center gap-4 px-1 text-[var(--text-primary)] hover:bg-[var(--surface-hover)] focus-visible:outline focus-visible:outline-[var(--active)]"><Icon size={22} className="shrink-0"/><span className="flex-1 text-sm font-medium">{title}</span><ChevronRight size={17} className="text-[var(--text-secondary)]"/></Link>)}</div>
  </div>;
}
