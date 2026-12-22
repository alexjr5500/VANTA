'use client';

import { useSyncExternalStore } from 'react';
import Link from 'next/link';
import { ArrowUp, Check, CircleAlert, LoaderCircle, Pause, X } from 'lucide-react';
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
  return <section aria-label="Post publishing" className="space-y-2 pb-2">
    {visible.map(job => <PublishRow key={job.id} job={job} token={token} />)}
  </section>;
}

function PublishRow({ job, token }: { job: PostJob; token: string }) {
  const { phase, ownerId, id, progress, total, done, publishStarted } = job;
  const uploading = phase === 'uploading';
  const publishing = phase === 'publishing';
  const completed = phase === 'completed';
  const cancelled = phase === 'cancelled';
  const interrupted = phase === 'failed' || cancelled;
  const network = /network|offline|failed to fetch|timed? ?out/i.test(job.error || '');
  const count = total > 1 ? done + ' of ' + total + ' uploaded' : '';
  const title = uploading ? 'Sending post' : publishing ? 'Publishing post' : completed ? 'Post published'
    : cancelled ? 'Upload cancelled' : publishStarted ? 'Post status unknown'
    : network ? 'Upload interrupted' : 'Upload failed';
  const detail = uploading ? count : publishStarted && interrupted ? 'Retry checks this post without sending it twice.'
    : cancelled ? count : network ? (count ? count + '. ' : '') + 'Check your connection.'
    : phase === 'failed' ? job.error || 'Try again.' : '';
  const Icon = completed ? Check : publishing ? LoaderCircle : cancelled ? Pause : uploading ? ArrowUp : CircleAlert;

  function dismiss() {
    if (interrupted && !window.confirm(publishStarted
      ? 'This post may already be published. Dismiss this notification?'
      : 'Discard this post and its attachments?')) return;
    dismissPost(id, ownerId, token);
  }

  return <div className="flex items-center gap-2 rounded-xl bg-[var(--surface)] pl-3 pr-1 text-[var(--text-primary)]">
    <div className="relative grid h-8 w-8 shrink-0 place-items-center text-theme-accent-base" aria-hidden="true">
      {uploading && <svg viewBox="0 0 36 36" className="absolute inset-0 h-full w-full -rotate-90" fill="none" stroke="currentColor" strokeWidth="3">
        <circle cx="18" cy="18" r="15" opacity=".2" />
        <circle cx="18" cy="18" r="15" pathLength="100" strokeDasharray={progress + ' 100'} strokeLinecap="round" />
      </svg>}
      <Icon size={uploading ? 16 : 22} className={publishing ? 'motion-safe:animate-spin' : ''} />
    </div>
    <div className="min-w-0 flex-1 py-2.5">
      <div className="flex flex-wrap items-center gap-x-2 text-sm font-semibold leading-5">
        <span role="status">{title}</span>
        {uploading && <span role="progressbar" aria-label="Overall upload progress" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={progress} className="text-xs tabular-nums text-[var(--text-secondary)]">{progress}%</span>}
      </div>
      {detail && <p className="text-xs leading-4 text-[var(--text-secondary)] [overflow-wrap:anywhere]">{detail}</p>}
    </div>
    {uploading && <button type="button" onClick={() => cancelPost(id, ownerId)} className="min-h-11 px-2 text-sm font-semibold">Cancel</button>}
    {interrupted && <button type="button" onClick={() => retryPost(id, ownerId, token)}
      className="min-h-11 min-w-11 text-sm font-semibold text-theme-accent-base">Retry</button>}
    {completed && <Link href={job.href || '/home'} onClick={dismiss} className="grid min-h-11 min-w-11 place-items-center text-sm font-semibold text-theme-accent-base">View post</Link>}
    {(interrupted || completed) && <button type="button" onClick={dismiss}
      aria-label={interrupted && !publishStarted ? 'Discard post' : 'Dismiss notification'}
      className="grid h-11 w-11 shrink-0 place-items-center text-[var(--text-secondary)]"><X size={18} /></button>}
  </div>;
}
