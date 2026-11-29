'use client';

import React, { type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Inbox } from 'lucide-react';
import Button from '@/components/ui/Button';

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  resetUrl?: string;
  className?: string;
}

export default function EmptyState({
  icon,
  title,
  description,
  action,
  resetUrl,
  className,
}: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center py-16 px-4 text-center', className)}>
      <div className="w-16 h-16 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-strong)] flex items-center justify-center mb-4">
        {icon || <Inbox size={24} className="text-[var(--text-secondary)]" aria-hidden="true" />}
      </div>
      <h3 className="text-[var(--text-primary)] font-medium text-lg mb-1">{title}</h3>
      {description && (
        <p className="text-[var(--text-secondary)] text-sm max-w-sm">{description}</p>
      )}
      {(action || resetUrl) && (
        <div className="mt-4">
          {action}
          {resetUrl && (
            <Button variant="outline" onClick={() => window.location.assign(resetUrl)}>
              Reset filters
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function EmptyStateSimple({ title, description }: { title: string; description?: string }) {
  return (
    <div className="text-center py-8">
      <p className="text-sm text-[var(--text-primary)]">{title}</p>
      {description && <p className="text-xs text-[var(--text-secondary)] mt-1">{description}</p>}
    </div>
  );
}
