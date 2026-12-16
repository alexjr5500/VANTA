'use client';

import { useSyncExternalStore } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { getJobs, subscribeUploads, retryUpload, cancelUpload, dismissUpload, type UploadJob } from '@/lib/uploads/store';

const empty: UploadJob[] = [];
const serverSnapshot = () => empty;

export default function StatusUploadProgress() {
  const jobs = useSyncExternalStore(subscribeUploads, getJobs, serverSnapshot).filter(job => job.kind === 'story' && job.phase !== 'completed');
  if (!jobs.length) return null;
  return (
    <div className="space-y-1.5 px-2 pb-1.5 pt-1" aria-label="Status uploads">
      {jobs.map(job => {
        const failed = job.phase === 'failed' || job.phase === 'cancelled';
        const active = job.phase === 'starting' || job.phase === 'uploading';
        const progress = Math.max(0, Math.min(100, Number.isFinite(job.progress) ? job.progress : 0));
        const label = job.phase === 'cancelled' ? 'Status upload cancelled' : failed ? 'Status upload failed' : job.phase === 'processing' ? 'Publishing Status…' : 'Uploading Status…';
        return (
          <div key={job.id} className="flex items-center gap-2 rounded-lg bg-[var(--surface-secondary)] px-3 py-1.5">
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className={failed ? 'text-[#ff9b9b]' : 'text-theme-accent-bright'} role="status">{label}</span>{active && <span className="tabular-nums text-theme-accent-bright">{Math.round(progress)}%</span>}
              </div>
              {!failed && <div className="mt-1 h-0.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="Status upload" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full bg-theme-accent-base" style={{ width: `${progress}%` }} /></div>}
              {failed && job.error && <p className="mt-0.5 break-words text-[11px] leading-4 text-white/65">{job.error}</p>}
            </div>
            {failed && <button type="button" aria-label="Retry Status upload" disabled={job.disabled} onClick={() => retryUpload(job)} className="grid h-11 w-11 shrink-0 place-items-center text-theme-accent-bright disabled:opacity-40"><RefreshCw size={15} /></button>}
            {(failed || active) && <button type="button" aria-label={failed ? 'Dismiss Status upload' : 'Cancel Status upload'} onClick={() => failed ? dismissUpload(job.id) : cancelUpload(job)} className="grid h-11 w-11 shrink-0 place-items-center text-white/50"><X size={16} /></button>}
          </div>
        );
      })}
    </div>
  );
}
