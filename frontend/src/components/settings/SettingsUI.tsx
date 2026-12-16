'use client';

/* ═══════════════════════════════════════════════════════════════
   VANTA Settings UI kit
   A small, consistent set of surfaces for the Settings experience.
   Accent tokens are driven by the user's Accent setting (Gold or
   Violet Purple) via the --settings-accent* variables. Surfaces, radii,
   spacing and type all inherit the existing VANTA design system.
   ═══════════════════════════════════════════════════════════════ */

import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { settingsLinkWithReturn } from '@/lib/settingsPersistence';
import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { localSettingsValue, settingsScrollKey, isSettingsPage } from '@/lib/settingsPersistence';
import { useLocalizedUiText } from '@/lib/i18n/useLocalizedUiText';

/* Accent — driven by the user's selected Accent setting (Gold/Violet Purple).
   The `--settings-accent*` tokens are re-mapped at the <html> root by the
   data-accent attribute (see globals.css). */
export const ACCENT = {
  bg: 'bg-[var(--settings-accent)]',
  solid: 'var(--settings-accent)',
  strong: 'var(--settings-accent-strong)',
  text: 'text-[var(--settings-accent-text)]',
  soft: 'bg-[var(--settings-accent-soft)]',
  softer: 'bg-[var(--settings-accent-softer)]',
  border: 'border-[var(--settings-accent-border)]',
};

type IconComponent = React.ComponentType<{
  size?: number | string;
  className?: string;
  strokeWidth?: number | string;
}>;

/* ────────────────────────────────────────────────────────────────
   Scroll restoration — returning from a sub-page keeps your place.
   ──────────────────────────────────────────────────────────────── */

/** The app's single mobile scroll container (see AppLayout [data-vanta-scroll]). */
function findScrollContainer(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  return document.querySelector('[data-vanta-scroll]');
}

// The shell restores once per route, rather than once for every link.
export function useScrollRestore() {
  return useCallback(() => {
    try {
      const pathname = window.location.pathname;
      if (!isSettingsPage(pathname)) return;
      const container = findScrollContainer();
      sessionStorage.setItem(settingsScrollKey(pathname), String(container?.scrollTop ?? Math.max(0, window.scrollY)));
    } catch { /* private browsing */ }
  }, []);
}

/* ────────────────────────────────────────────────────────────────
   Local preferences — immediate local persistence with a subtle
   "saved" confirmation. Used for preferences without a backend
   column so the experience still feels instant and durable.
   ──────────────────────────────────────────────────────────────── */

export function useLocalPrefs<T extends Record<string, boolean | string>>(key: string, defaults: T) {
  const [prefs, setPrefs] = useState<T>(defaults);
  const [hydrated, setHydrated] = useState(false);
  const [savedVisible, setSavedVisible] = useState(false);
  const [saveError, setSaveError] = useState('');
  const current = useRef(defaults);
  const initial = useRef(defaults);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    setHydrated(false);
    setSavedVisible(false);
    setSaveError('');
    let next = initial.current;
    try { next = localSettingsValue(localStorage.getItem(key), initial.current); }
    catch { setSaveError('Device storage is unavailable.'); }
    current.current = next;
    setPrefs(next);
    setHydrated(true);
    return () => { if (savedTimer.current) clearTimeout(savedTimer.current); };
  }, [key]);
  const set = useCallback((k: keyof T, value: T[keyof T]) => {
    if (!hydrated) return;
    const next = { ...current.current, [k]: value } as T;
    try {
      localStorage.setItem(key, JSON.stringify(next));
      if(key==='vanta_content_extras')window.dispatchEvent(new Event('vanta-content-prefs'));
      current.current = next;
      setPrefs(next);
      setSaveError('');
      setSavedVisible(true);
      if (savedTimer.current) clearTimeout(savedTimer.current);
      savedTimer.current = setTimeout(() => setSavedVisible(false), 1400);
    } catch {
      setSavedVisible(false);
      setSaveError('Could not save on this device. Try again.');
    }
  }, [key, hydrated]);
  return { prefs, set, hydrated, savedVisible, saveError };
}

/* ────────────────────────────────────────────────────────────────
   SavedChip — quiet inline confirmation
   ──────────────────────────────────────────────────────────────── */

export function SavedChip({ visible = true }: { visible?: boolean }) {
  if (!visible) return null;
  return (
    <span role="status" className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--settings-accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--settings-accent-text)]">
      <Check size={9} strokeWidth={3} aria-hidden="true" />
      saved
    </span>
  );
}

/* ────────────────────────────────────────────────────────────────
   SettingsToggle — smooth, accessible iOS-style switch
   ──────────────────────────────────────────────────────────────── */

export function SettingsToggle({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (_next: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative h-11 w-11 shrink-0 rounded-xl outline-none',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--active)]',
        disabled && 'cursor-not-allowed opacity-50'
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute left-0 top-1/2 h-6 w-11 -translate-y-1/2 rounded-full transition-colors duration-200 motion-reduce:transition-none',
          checked ? 'bg-[var(--active)]' : 'bg-[var(--text-muted)]'
        )}
      >
        <span
          className={cn(
            'absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-[#fff] shadow-sm transition-transform duration-200 motion-reduce:transition-none',
            checked ? 'translate-x-[20px]' : 'translate-x-0'
          )}
          style={{ transitionTimingFunction: 'var(--ease-spring)' }}
        />
      </span>
    </button>
  );
}
/* ────────────────────────────────────────────────────────────────
   SettingsGroup — one logical section header, separated by whitespace
   ──────────────────────────────────────────────────────────────── */

export function SettingsGroup({
  icon: Icon,
  title,
  description,
  children,
  right,
}: {
  icon?: IconComponent;
  title?: string;
  description?: string;
  children: ReactNode;
  right?: ReactNode;
}) {
  const tr = useLocalizedUiText();
  return (
    <section className="space-y-2.5">
      {(title || description) && (
        <div className="flex items-center gap-2 px-1">
          {Icon && (
            <span
              className="grid h-5 w-5 shrink-0 place-items-center rounded-md text-[var(--vanta-gold)]"
              aria-hidden="true"
            >
              <Icon size={12} strokeWidth={2.5} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            {title && (
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--text-secondary)]">
                {tr(title)}
              </h2>
            )}
            {description && (
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                {tr(description)}
              </p>
            )}
          </div>
          {right && <span className="shrink-0">{right}</span>}
        </div>
      )}
      <div className="space-y-2">{children}</div>
    </section>
  );
}

/* ────────────────────────────────────────────────────────────────
   SettingsLink — navigation row (opens its own focused page)
   ──────────────────────────────────────────────────────────────── */

export function SettingsLink({
  href,
  icon: Icon,
  title,
  description,
  value,
  trailing,
}: {
  href: string;
  icon?: IconComponent;
  title: string;
  description?: string;
  value?: string;
  trailing?: ReactNode;
}) {
  const saveScroll = useScrollRestore();
  const pathname = usePathname();
  const tr = useLocalizedUiText();
  return (
    <Link
      href={settingsLinkWithReturn(href, pathname)}
      prefetch={false}
      onClick={saveScroll}
      className="group flex min-h-[62px] items-center gap-3.5 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-3 transition-colors hover:bg-[var(--surface-hover)] active:bg-[var(--surface-active)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)]"
    >
      {Icon && (
        <span
          className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-[var(--active-soft)] text-[var(--active)] transition-colors"
          aria-hidden="true"
        >
          <Icon size={17} strokeWidth={1.9} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block break-words text-sm font-medium text-[var(--text-primary)]">
          {tr(title)}
        </span>
        {description && (
          <span className="mt-0.5 block text-xs leading-relaxed text-[var(--text-secondary)]">
            {tr(description)}
          </span>
        )}
      </span>
      {trailing}
      {value && (
        <span className="max-w-[140px] shrink-0 truncate text-xs text-[var(--text-secondary)]">
          {value}
        </span>
      )}
      <ChevronRight
        size={15}
        className="shrink-0 text-[var(--text-secondary)] transition-colors group-hover:text-[var(--text-primary)]"
        aria-hidden="true"
      />
    </Link>
  );
}
/* ────────────────────────────────────────────────────────────────
   ToggleRow — setting + short description + toggle (no noise)
   ──────────────────────────────────────────────────────────────── */

export function ToggleRow({
  icon: Icon,
  title,
  description,
  checked,
  onChange,
  disabled,
  saved,
}: {
  icon?: IconComponent;
  title: string;
  description?: string;
  checked: boolean;
  onChange: (_next: boolean) => void;
  disabled?: boolean;
  saved?: boolean;
}) {
  return (
    <div className="flex min-h-[62px] items-center gap-3.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
      {Icon && (
        <span
          className={cn(
            'grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-[var(--active-soft)] transition-colors',
            'text-[var(--active)]'
          )}
          aria-hidden="true"
        >
          <Icon size={17} strokeWidth={1.9} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span
            className={cn(
              'break-words text-sm font-medium text-[var(--text-primary)]',
              disabled && 'opacity-50'
            )}
          >
            {title}
          </span>
          {saved && <SavedChip />}
        </span>
        {description && (
          <span className="mt-0.5 block text-xs leading-relaxed text-[var(--text-secondary)]">
            {description}
          </span>
        )}
      </div>
      <div className="shrink-0">
        <SettingsToggle
          checked={checked}
          onChange={onChange}
          disabled={disabled}
          label={title}
        />
      </div>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────
   SelectRow — inline, expandable option picker (iOS-style)
   ──────────────────────────────────────────────────────────────── */

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
}

export function SelectRow({
  icon: Icon,
  title,
  description,
  value,
  options,
  onSelect,
  disabled,
  right,
  saved,
}: {
  icon?: IconComponent;
  title: string;
  description?: string;
  value: string;
  options: SelectOption[];
  onSelect: (_value: string) => void;
  disabled?: boolean;
  right?: ReactNode;
  saved?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);

  return (
    <div className={cn(disabled && 'pointer-events-none')}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        aria-expanded={open}
        className={cn(
          'flex min-h-[62px] w-full items-center gap-3.5 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-3 text-left transition-colors hover:bg-[var(--surface-hover)] active:bg-[var(--surface-active)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--active)]',
          disabled && 'opacity-40'
        )}
      >
        {Icon && (
          <span
            className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-[var(--active-soft)] text-[var(--active)]"
            aria-hidden="true"
          >
            <Icon size={17} strokeWidth={1.9} />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm font-medium text-[var(--text-primary)]">
            {title}
          </span>
          {description && (
            <span className="mt-0.5 block text-xs leading-relaxed text-[var(--text-secondary)]">
              {description}
            </span>
          )}
        </span>
        {right}
        {saved && <SavedChip />}
        {current && (
          <span className="max-w-[140px] shrink-0 truncate text-xs text-[var(--text-secondary)]">
            {current.label}
          </span>
        )}
        <ChevronDown
          size={15}
          className={cn(
            'shrink-0 text-[var(--text-secondary)] transition-transform duration-200 motion-reduce:transition-none',
            open && 'rotate-180'
          )}
          aria-hidden="true"
        />
      </button>

      {open && !disabled && (
          <div>
            <div className="space-y-1.5 px-4 pb-3">
              {options.map((option) => {
                const selected = option.value === value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={selected}
                    disabled={disabled}
                    onClick={() => {
                      if (disabled) return;
                      onSelect(option.value);
                      setOpen(false);
                    }}
                    className={cn(
                      'flex w-full items-center justify-between gap-3 rounded-[10px] px-3.5 py-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--settings-accent)]',
                      selected
                        ? 'bg-[var(--active-soft)]'
                        : 'bg-[var(--surface)] hover:bg-[var(--surface-hover)]'
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm text-[var(--text-primary)]">
                        {option.label}
                      </span>
                      {option.description && (
                        <span className="mt-0.5 block text-xs leading-relaxed text-[var(--text-secondary)]">
                          {option.description}
                        </span>
                      )}
                    </span>
                    {selected && (
                      <Check
                        size={16}
                        strokeWidth={2.5}
                        className="shrink-0 text-[var(--active-bright)]"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
    </div>
  );
}