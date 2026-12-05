import Link from 'next/link';

/** An ordinary feed item, not global chrome: it scrolls below Home's filters
 * and lets the existing native story/header safe-area treatment remain intact. */
export default function SuspensionFeedNotice() {
  return (
    <section data-vanta-suspension-notice aria-labelledby="suspension-feed-title" className="border-b border-[var(--border)] px-4 py-6 sm:px-6">
      <h1 id="suspension-feed-title" className="max-w-[28ch] text-2xl font-bold leading-tight tracking-tight text-[var(--text-primary)]">Your account has been suspended</h1>
      <p className="mt-2 max-w-prose text-sm leading-relaxed text-[var(--text-secondary)]">
        Your account is in read-only mode. You can browse VANTA, but you can&apos;t post, repost, like, or change your account. If you think we got this wrong, you can{' '}
        <Link href="/account/suspended" className="font-medium text-[var(--active)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--active)]">submit an appeal</Link>.
      </p>
    </section>
  );
}
