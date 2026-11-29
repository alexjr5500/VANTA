'use client';

import type { ReactNode } from 'react';
import { CircleAlert, Inbox } from 'lucide-react';

type ScreenFeedbackProps = {
  kind: 'error' | 'empty';
  title: string;
  description?: string;
  icon?: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
};

/** Ordinary content feedback; immersive media retains its dark surface. */
export default function ScreenFeedback({ kind, title, description, icon, actionLabel, onAction }: ScreenFeedbackProps) {
  const Icon = kind === 'error' ? CircleAlert : Inbox;
  return (
    <section className="flex min-h-60 flex-col items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-12 text-center">
      <div role={kind === 'error' ? 'alert' : 'status'} className="max-w-sm">
        <span aria-hidden="true" className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-[var(--surface-secondary)] text-[var(--text-secondary)]">
          {icon ?? <Icon size={24} />}
        </span>
        <h2 className="mt-4 text-base font-semibold text-[var(--text-primary)]">{title}</h2>
        {description && <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">{description}</p>}
      </div>
      {actionLabel && onAction && <button type="button" onClick={onAction} className="btn-primary mt-5 min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--active)] motion-reduce:transition-none">{actionLabel}</button>}
    </section>
  );
}
