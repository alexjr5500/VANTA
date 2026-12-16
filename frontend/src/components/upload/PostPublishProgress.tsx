'use client';

import { useSyncExternalStore } from 'react';
import Link from 'next/link';
import { CheckCircle2, X } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { getPostJobs, subscribePostJobs, retryPost, cancelPost, dismissPost, type PostJob } from '@/lib/uploads/postStore';

const empty: PostJob[] = [];
const serverSnapshot = () => empty;
export default function PostPublishProgress() {
  const { user, token } = useAuth();
  const jobs = useSyncExternalStore(subscribePostJobs, getPostJobs, serverSnapshot);
  if (!user?.id || !token) return null;
  const ownerId = user.id;
  const visible = jobs.filter(job => job.ownerId === ownerId);
  if (!visible.length) return null;
  return <section className="space-y-2 px-3 py-2" aria-label="Post publishing">
    {visible.map(job => <div key={job.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-[var(--text-primary)]">
      <div className="flex items-center justify-between gap-2">
        <p role="status" className="flex min-w-0 items-center gap-2 text-sm font-semibold">
          {job.phase === 'completed' && <CheckCircle2 size={18} className="shrink-0 text-theme-accent-base" />}
          {job.phase === 'uploading' ? `Sending post… ${job.progress}%` : job.phase === 'publishing' ? 'Publishing post…' : job.phase === 'completed' ? 'Your post was sent' : job.phase === 'cancelled' ? 'Upload cancelled' : job.publishStarted ? 'Publication not confirmed' : 'Post could not be sent'}
        </p>
        {job.phase === 'uploading' && <button type="button" onClick={() => cancelPost(job.id, ownerId)} className="min-h-10 text-xs font-semibold text-theme-accent-base">Cancel</button>}
        {job.phase === 'completed' && <><Link href={job.href || '/home'} onClick={() => dismissPost(job.id, ownerId, token)} className="text-sm font-semibold text-theme-accent-base">View Post</Link><button type="button" aria-label="Dismiss confirmation" onClick={() => dismissPost(job.id, ownerId, token)} className="grid h-10 w-10 shrink-0 place-items-center"><X size={18} /></button></>}
      </div>
      {['uploading', 'publishing'].includes(job.phase) && <div role="progressbar" aria-label="Media upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={job.progress} className="mt-2 h-1 overflow-hidden rounded-full bg-[var(--border)]"><div className="h-full rounded-full bg-theme-accent-base transition-[width]" style={{ width: job.progress + '%' }} /></div>}
      {job.phase === 'uploading' && job.total > 0 && <p className="mt-1 text-xs text-[var(--text-muted)]">{job.done} of {job.total} attachments uploaded</p>}
      {['failed', 'cancelled'].includes(job.phase) && <>
        {job.error && <p className="mt-1 break-words text-xs text-[var(--text-muted)]">{job.error}</p>}
        {job.publishStarted && <p className="mt-1 text-xs text-[var(--text-muted)]">Retry checks the same publication without creating a duplicate.</p>}
        <div className="mt-2 flex gap-3">
          <button type="button" onClick={() => retryPost(job.id, ownerId, token)} className="min-h-10 rounded-full bg-theme-accent-base px-4 text-xs font-bold text-black">Retry</button>
          <button type="button" onClick={() => { if (!job.publishStarted || window.confirm('This post may already have been published. Dismiss this notification?')) dismissPost(job.id, ownerId, token); }} className="min-h-10 text-xs">Dismiss</button>
        </div>
      </>}
    </div>)}
  </section>;
}
