// Shared presentational pieces for the restricted-account screens.
// Kept dependency-light so both /account/suspended and /account/banned reuse
// identical VANTA branding, appeal copy, and form fields.
import type { ReactNode } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import VantaLogo from '@/components/ui/VantaLogo';

export function AccountNoticeShell({
  eyebrow,
  icon,
  title,
  description,
  children,
}: {
  eyebrow: string;
  icon: ReactNode;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-center px-4 pb-0 pt-6 sm:px-6 sm:pt-10">
      <VantaLogo size={34} showText />
      <p className="mt-4 text-xs font-medium text-[var(--text-secondary)]">{eyebrow}</p>
      <section aria-labelledby="account-notice-title" className="mt-4 w-full text-left px-1">
        <span className="grid h-10 w-10 place-items-center text-[var(--vanta-gold)]" aria-hidden>
          {icon}
        </span>
        <h1 id="account-notice-title" className="mt-3 text-xl font-semibold text-[var(--text-primary)]">{title}</h1>
        <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">{description}</p>
        {children}
      </section>
    </div>
  );
}

export function NoticeRows({ rows }: { rows: Array<{ label: string; value: ReactNode } | null> }) {
  const visible = rows.filter(Boolean) as Array<{ label: string; value: ReactNode }>;
  if (visible.length === 0) return null;
  return (
    <dl className="mt-4 divide-y divide-white/10 border-t border-[var(--border)] text-sm">
      {visible.map((row) => (
        <div key={row.label} className="grid grid-cols-[minmax(5rem,auto)_1fr] items-start gap-3 py-3">
          <dt className="text-[var(--text-secondary)]">{row.label}</dt>
          <dd className="min-w-0 break-words text-right text-[var(--text-primary)]">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function InlineStatus({ tone, children }: { tone: 'success' | 'danger' | 'info'; children: ReactNode }) {
  const classes =
    tone === 'success'
      ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-200'
      : tone === 'danger'
        ? 'border-red-500/25 bg-red-500/10 text-red-200'
        : 'border-[var(--border)] bg-black/40 text-white/70';
  return (
    <p role="status" className={`mt-3 rounded-2xl border p-3 text-sm ${classes}`}>
      {children}
    </p>
  );
}

export function AbuseNote() {
  return (
    <p className="mt-4 flex items-start gap-2 pb-6 text-xs leading-relaxed text-[var(--text-secondary)]">
      <AlertTriangle size={12} className="mt-0.5 shrink-0" aria-hidden />
      Abusing the appeal process may delay review. Nothing on this screen grants
      access to posting, messaging, or any other restricted feature.
    </p>
  );
}

export function CenteredSpinner({ label }: { label: string }) {
  return (
    <p className="mt-6 inline-flex items-center gap-2 text-sm text-[var(--text-secondary)]" role="status">
      <Loader2 size={15} className="animate-spin" aria-hidden /> {label}
    </p>
  );
}
