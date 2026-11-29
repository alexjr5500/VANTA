'use client';

import React, { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  helperText?: string;
  icon?: ReactNode;
  rightIcon?: ReactNode;
  onRightIconClick?: () => void;
  /** Accessible name for a clickable trailing icon (e.g. Show password). */
  rightIconLabel?: string;
}

const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ label, error, helperText, icon, rightIcon, onRightIconClick, rightIconLabel, className, id, 'aria-describedby': describedBy, 'aria-invalid': invalid, ...props }, ref) => {
    const generatedId = useId();
    const inputId = id || generatedId;
    const descriptionIds = [describedBy, error ? `${inputId}-error` : helperText ? `${inputId}-helper` : undefined].filter(Boolean).join(' ') || undefined;

    return (
      <div className="space-y-1.5">
        {label && (
          <label htmlFor={inputId} className="form-label">
            {label}
          </label>
        )}
        <div className="relative group">
          {icon && (
            <div aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] group-focus-within:text-[var(--active)] transition-colors duration-200">
              {icon}
            </div>
          )}
          <input
            ref={ref}
            id={inputId}
            className={cn(
              'form-input border-[var(--border-strong)] focus:border-[var(--active)]',
              icon && 'pl-10',
              rightIcon && 'pr-14',
              error && 'border-red-500/30 focus:border-red-500/40 focus:shadow-[0_0_0_1px_rgba(239,68,68,0.1)]',
              className
            )}
            aria-invalid={error ? true : invalid}
            aria-describedby={descriptionIds}
            {...props}
          />
          {rightIcon && (onRightIconClick ? (
            <button
              type="button"
              onClick={onRightIconClick}
              disabled={props.disabled}
              className="absolute right-1 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] active:bg-[var(--surface-active)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)] disabled:opacity-50"
              aria-label={rightIconLabel || props['aria-label'] || 'Input action'}
            >
              <span aria-hidden="true">{rightIcon}</span>
            </button>
          ) : (
            <span aria-hidden="true" className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]">{rightIcon}</span>
          ))}
        </div>
        {error && (
          <p id={`${inputId}-error`} className="text-red-400 text-xs mt-1" role="alert">
            {error}
          </p>
        )}
        {helperText && !error && (
          <p id={`${inputId}-helper`} className="text-[var(--text-secondary)] text-xs mt-1">
            {helperText}
          </p>
        )}
      </div>
    );
  }
);

Input.displayName = 'Input';

export default Input;