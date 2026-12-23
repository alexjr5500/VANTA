'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { apiGet, apiPost } from '@/lib/apiClient';
import { changeLibrary, library } from '@/lib/mediaLibrary';

type Preference = { allowVideoDownloads: boolean };
const endpoint = '/api/reels/downloads/preference';
export default function MediaSettings() {
  const { user, token } = useAuth();
  const id = user?.id || '';
  const [data, setData] = useState(() => library(''));
  const [allowed, setAllowed] = useState<boolean>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'watched'|'downloads'|'collections'>('watched');
  useEffect(() => {
    const sync = () => setData(library(id));
    sync();
    window.addEventListener('vanta-media-change', sync);
    return () => window.removeEventListener('vanta-media-change', sync);
  }, [id]);
  useEffect(() => {
    let current = true;
    setAllowed(undefined);
    setError('');
    if (token) void apiGet<Preference>(endpoint, token, { skipCache: true })
      .then(row => { if (current) setAllowed(row.allowVideoDownloads); })
      .catch(() => { if (current) setError('Could not load download preferences.'); });
    return () => { current = false; };
  }, [token]);
  const toggle = async () => {
    if (allowed === undefined || !token || saving) return;
    setSaving(true);
    setError('');
    try {
      const saved = await apiPost<Preference>(endpoint, { allowVideoDownloads: !allowed }, token);
      setAllowed(saved.allowVideoDownloads);
    } catch { setError('Could not update download preferences.'); }
    finally { setSaving(false); }
  };
  const link = (path: string) => /^\/(post|reels)\/[\w-]+$/.test(path)
    ? <Link href={path} className="flex-1 py-3">{path.startsWith('/reels/') ? 'Reel' : 'Post'} · {path.slice(-7)}</Link> : null;
  return <main className="mx-auto h-full max-w-xl overflow-y-auto px-5 pb-32 pt-5 text-sm">
    <header className="mb-7 flex items-center gap-4"><Link aria-label="Back to settings" href="/settings"><ArrowLeft/></Link><h1 className="text-xl font-semibold">Media library</h1></header>
    <label className="flex min-h-12 items-center justify-between gap-4 font-medium">Allow downloads of my public videos
      <input type="checkbox" role="switch" disabled={saving || allowed === undefined} checked={allowed ?? false} onChange={toggle} className="size-5 accent-amber-400"/>
    </label>
    <p className="text-xs opacity-70">Applies to new VANTA downloads. Copies already saved stay on the recipient’s device.</p>
    {error && <p role="alert">{error}</p>}
    <Link className="block py-5 text-theme-accent-base" href="/settings/content">Data Saver and playback quality</Link>
    <nav className="flex justify-between">{(['watched','downloads','collections'] as const).map(key =>
      <button key={key} aria-pressed={tab===key} onClick={() => setTab(key)} className="min-h-11 capitalize aria-pressed:font-semibold aria-pressed:text-theme-accent-base">{key}</button>)}</nav>
    <p className="my-3 text-xs opacity-70">Stored on this device. Removing a link leaves downloaded files intact.</p>
    {tab === 'collections' ? Object.entries(data.collections).map(([name,paths]) =>
      <section key={name}><h2 className="mt-4 font-semibold">{name}</h2>{paths.map(path =>
        <div className="flex" key={path}>{link(path)}<button onClick={() => changeLibrary(id,d => {
          d.collections[name] = d.collections[name].filter(p => p !== path);
          if (!d.collections[name].length) delete d.collections[name];
        })}>Remove</button></div>)}</section>) :
      data[tab].map(row => <div key={row.path} className="flex items-center gap-3">{link(row.path)}
        <span className="text-xs opacity-70">{new Date(row.at).toLocaleDateString()}</span>
        <button className="min-h-11" onClick={() => changeLibrary(id,d => { d[tab] = d[tab].filter(entry => entry.path !== row.path); })}>Remove</button></div>)}
    {!Object.keys(data[tab]).length && <p className="py-8 text-center opacity-70">Nothing here yet</p>}
    <h2 className="mt-6 font-semibold">Recommendations</h2>
    <button className="min-h-12 text-theme-accent-base" onClick={() => changeLibrary(id,d => { d.seen=[]; d.scores={}; d.dismissed=[]; })}>Reset viewing preferences</button>
    {!!data.hidden.length && <button className="block min-h-12" onClick={() => changeLibrary(id,d => { d.hidden=[]; })}>Unhide creators ({data.hidden.length})</button>}
  </main>;
}
