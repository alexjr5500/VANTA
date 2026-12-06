import Link from 'next/link';

/** Inline Home feed notice; it does not own native chrome or safe-area insets. */
export default function SuspensionFeedNotice() {
  return (
    <aside data-testid="home-suspension-notice" data-vanta-suspension-notice aria-labelledby="home-suspension-heading" className="mb-1 border-b border-[var(--border)] px-2 py-4 sm:px-3">
      <h2 id="home-suspension-heading" className="max-w-[28rem] text-xl font-bold leading-tight text-[var(--text-primary)]">
        Your account has been suspended
      </h2>
      <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
        Your account is in read-only mode. You can browse VANTA, but cannot interact, publish content or change your account. If you believe this decision is incorrect, you can{' '}
        <Link href="/account/suspended" className="font-medium text-[var(--active)] hover:underline focus-visible:underline">
          submit an appeal
        </Link>.
      </p>
    </aside>
  );
}
