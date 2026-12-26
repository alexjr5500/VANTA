'use client';

import { useState } from 'react';
import { Link2 } from 'lucide-react';
import { intentPath, labels, postActions, type Action } from '@/lib/socialIntent';
import { useToast } from '@/components/ui/Toast';

export default function ActionLinks({ kind, target }: { kind: 'follow' | 'join' | 'post'; target: string }) {
  const [open, setOpen] = useState(false);
  const [fallback, setFallback] = useState('');
  const toast = useToast();
  const choices: readonly Action[] = kind === 'post' ? postActions : [kind];
  if (!intentPath(choices[0], target)) return null;
  async function copy(action: Action) {
    const path = intentPath(action, target);
    if (!path) return;
    const url = location.origin + path;
    try {
      await navigator.clipboard.writeText(url);
      setFallback('');
      setOpen(false);
      toast.success(labels[action] + ' link copied');
    } catch { setFallback(url); }
  }
  return <div className="text-left text-sm">
    <button type="button" aria-expanded={kind === 'post' ? open : undefined}
      onClick={() => kind === 'post' ? setOpen(value => !value) : void copy(kind)}
      className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 font-medium hover:bg-white/[.06]">
      <Link2 size={17}/>Copy {kind === 'post' ? 'action' : kind} link
    </button>
    {open && <div data-vanta-origin-menu className="flex flex-wrap gap-1 px-2">{choices.map(action =>
      <button key={action} type="button" onClick={() => void copy(action)} aria-label={'Copy ' + action + ' link'}
        className="min-h-11 rounded-lg bg-white/[.07] px-3">{labels[action]}</button>)}</div>}
    {fallback && <input aria-label="Select and copy action link" readOnly value={fallback} onFocus={event => event.target.select()} className="w-full bg-transparent p-2"/>}
  </div>;
}
