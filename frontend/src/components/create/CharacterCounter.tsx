'use client';

import React from 'react';
import { cn } from '@/lib/utils';

interface CharacterCounterProps {
  current: number;
  max: number;
  className?: string;
  id?: string;
}

export default function CharacterCounter({ current, max, className, id }: CharacterCounterProps) {
  const percentage = (current / max) * 100;
  const isNearLimit = current >= max * 0.85;
  const isAtLimit = current >= max;
  const isOverLimit = current > max;
  const status = isOverLimit ? `${current - max} over the limit` : isAtLimit ? 'Character limit reached' : `${max - current} remaining`;

  return (
    <div id={id} className={cn('flex items-center gap-2', className)}>
      <div aria-hidden="true" className="relative h-7 w-7 shrink-0">
        <svg className="h-7 w-7 -rotate-90" viewBox="0 0 32 32">
          <circle
            cx="16"
            cy="16"
            r="13"
            fill="none"
            stroke="var(--border-strong)"
            strokeWidth="2.5"
          />
          <circle
            cx="16"
            cy="16"
            r="13"
            fill="none"
            stroke={isOverLimit ? 'var(--vanta-composer-danger-ink, #ff9b9b)' : 'var(--vanta-composer-accent-ink, var(--vanta-gold))'}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={`${2 * Math.PI * 13}`}
            strokeDashoffset={`${2 * Math.PI * 13 * (1 - Math.min(percentage, 100) / 100)}`}
            className="transition-all duration-300"
          />
        </svg>
        {isAtLimit && (
          <span className="absolute inset-0 grid place-items-center text-xs font-bold text-[var(--text-primary)]">
            {isOverLimit ? '!' : '0'}
          </span>
        )}
      </div>
      <span
        className={cn(
          'text-[13px] font-semibold tabular-nums leading-5 transition-colors',
          isOverLimit ? 'text-[var(--vanta-composer-danger-ink,#ff9b9b)]' : isNearLimit ? 'text-[var(--vanta-composer-accent-ink,var(--vanta-gold-bright))]' : 'text-[var(--text-secondary)]'
        )}
      >
        {current} / {max}<span className="sr-only"> characters, {status}</span>
      </span>
    </div>
  );
}