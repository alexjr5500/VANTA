'use client';
import { useEffect, useSyncExternalStore } from 'react';
import { useAuth } from '@/context/AuthContext';
import { bindDownloads, cancelDownload, currentJob, dismissDownload, retryDownload, subscribeJob } from '@/lib/postVideoDownload';

export default function DownloadManager() {
  const { user, token } = useAuth();
  const job = useSyncExternalStore(subscribeJob, currentJob, () => null);
  useEffect(() => { bindDownloads(user?.id || '', token || ''); }, [user?.id, token]);
  useEffect(() => {
    if (job?.state !== 'saved' && job?.state !== 'started') return;
    const timer = setTimeout(dismissDownload, 5000);
    return () => clearTimeout(timer);
  }, [job]);
  if (!user || !job) return null;
  const busy = job.state === 'working';
  return <aside aria-label="Video download" className="fixed inset-x-3 top-[calc(12px+var(--vanta-edge-safe-top,env(safe-area-inset-top)))] z-[250] mx-auto flex max-w-md items-center gap-3 rounded-xl bg-[#202630] px-4 py-2 text-sm text-white">
    <div className="min-w-0 flex-1" role="status">{busy ? job.progress === 1 ? 'Saving…' : job.progress ? `Downloading · ${Math.floor(job.progress*100)}%` : 'Preparing download…' : job.message || (job.state === 'saved' ? 'Saved to Movies/VANTA' : 'Browser download started')}
    {busy && <progress className="block h-1 w-full accent-amber-400" max={1} value={job.progress || undefined}/>}</div>
    {busy ? job.progress < 1 && <button className="min-h-11" onClick={cancelDownload}>Cancel</button> : <>
      {job.message && <button className="min-h-11 text-amber-300" onClick={retryDownload}>Retry</button>}
      <button className="min-h-11" onClick={dismissDownload}>Dismiss</button></>}
  </aside>;
}
